//! Town Hall: one contract, every politician is a number.
//!
//! Citizens donate to a politician by calling `donate` with a muxed address
//! `W(town_hall, politician_id)`. The contract enforces the per-cycle budget
//! and the one-politician-per-ministry lock-in, then moves the coins from the
//! citizen's wallet into the Town Hall addressed to that `W`, so the public
//! record carries the standard `to_muxed_id`. The contract never stores a
//! muxed address and never knows the standings: those live only in the
//! event history, which is the point (CAP-84).
#![no_std]

use soroban_sdk::{
    contract, contracterror, contractimpl, contracttype, symbol_short, token, Address, Env,
    MuxedAddress,
};

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum Error {
    AlreadyInitialized = 1,
    NotInitialized = 2,
    /// The muxed address does not point at this Town Hall.
    NotTheTownHall = 3,
    /// A plain `C…` address was passed; a politician number is required.
    NoPolitician = 4,
    /// The politician number is zero or belongs to no ministry.
    UnknownPolitician = 5,
    /// This donation would exceed the citizen's budget for the cycle.
    OverBudget = 6,
    /// The citizen already backed a different politician in this ministry
    /// this cycle.
    LockedIn = 7,
    /// Amount must be positive.
    BadAmount = 8,
    /// The Town Hall does not know the standings. Read the events.
    TheTownHallDoesNotKnow = 9,
}

#[contracttype]
#[derive(Clone)]
pub struct Config {
    pub admin: Address,
    /// The Stellar Asset Contract (or SEP-41 token) citizens donate in.
    pub token: Address,
    /// Unix timestamp of the start of cycle 0.
    pub cycle_start: u64,
    /// Cycle length in seconds.
    pub cycle_len: u64,
    /// Budget per citizen per cycle, in the token's smallest unit.
    pub budget: i128,
    /// Politician numbers `1..ministry_size` belong to ministry 0,
    /// `ministry_size..2*ministry_size` to ministry 1, and so on.
    pub ministry_size: u64,
    /// Number of ministries. Numbers beyond `ministries * ministry_size` are
    /// unknown politicians.
    pub ministries: u32,
}

#[contracttype]
#[derive(Clone)]
pub enum DataKey {
    Config,
    /// Total donated by a citizen in a cycle.
    Spent(u64, Address),
    /// The politician a citizen backed in a ministry in a cycle.
    Pick(u64, Address, u32),
}

/// Rough ledgers per second on testnet, used to size temporary-storage TTLs.
const LEDGERS_PER_SECOND_INV: u64 = 5;
const TTL_BUFFER_LEDGERS: u32 = 2_000;

#[contract]
pub struct TownHall;

#[contractimpl]
impl TownHall {
    pub fn init(env: Env, config: Config) -> Result<(), Error> {
        if env.storage().instance().has(&DataKey::Config) {
            return Err(Error::AlreadyInitialized);
        }
        env.storage().instance().set(&DataKey::Config, &config);
        Ok(())
    }

    pub fn config(env: Env) -> Result<Config, Error> {
        env.storage()
            .instance()
            .get(&DataKey::Config)
            .ok_or(Error::NotInitialized)
    }

    /// The current cycle number, from ledger time.
    pub fn cycle(env: Env) -> Result<u64, Error> {
        let cfg = Self::config(env.clone())?;
        Ok(Self::cycle_for(&env, &cfg))
    }

    /// The one number the chain knows: the Town Hall's token balance.
    pub fn balance(env: Env) -> Result<i128, Error> {
        let cfg = Self::config(env.clone())?;
        Ok(token::TokenClient::new(&env, &cfg.token).balance(&env.current_contract_address()))
    }

    /// How much a citizen has donated this cycle.
    pub fn spent(env: Env, citizen: Address) -> Result<i128, Error> {
        let cfg = Self::config(env.clone())?;
        let cycle = Self::cycle_for(&env, &cfg);
        Ok(env
            .storage()
            .temporary()
            .get(&DataKey::Spent(cycle, citizen))
            .unwrap_or(0))
    }

    /// Which politician a citizen backed in a ministry this cycle, if any.
    pub fn pick(env: Env, citizen: Address, ministry: u32) -> Result<Option<u64>, Error> {
        let cfg = Self::config(env.clone())?;
        let cycle = Self::cycle_for(&env, &cfg);
        Ok(env
            .storage()
            .temporary()
            .get(&DataKey::Pick(cycle, citizen, ministry)))
    }

    /// Donate `amount` to the politician named by `to`, which must be
    /// `W(this contract, politician_id)`.
    ///
    /// Rules, enforced here because a payment to a `W` address on its own
    /// runs no code:
    /// - the citizen's total this cycle may not exceed the budget;
    /// - one politician per ministry per cycle, locked in on first donation.
    pub fn donate(env: Env, citizen: Address, to: MuxedAddress, amount: i128) -> Result<(), Error> {
        citizen.require_auth();
        if amount <= 0 {
            return Err(Error::BadAmount);
        }
        let cfg = Self::config(env.clone())?;

        if to.address() != env.current_contract_address() {
            return Err(Error::NotTheTownHall);
        }
        let politician = to.id().ok_or(Error::NoPolitician)?;
        let ministry = Self::ministry_of(&cfg, politician)?;
        let cycle = Self::cycle_for(&env, &cfg);

        let spent_key = DataKey::Spent(cycle, citizen.clone());
        let spent: i128 = env.storage().temporary().get(&spent_key).unwrap_or(0);
        if spent + amount > cfg.budget {
            return Err(Error::OverBudget);
        }

        let pick_key = DataKey::Pick(cycle, citizen.clone(), ministry);
        match env.storage().temporary().get::<DataKey, u64>(&pick_key) {
            Some(p) if p != politician => return Err(Error::LockedIn),
            _ => {}
        }

        // Move the coins. The SAC strips the id, credits this contract's one
        // balance, and emits `transfer` with `to_muxed_id` = politician.
        token::TokenClient::new(&env, &cfg.token).transfer(&citizen, &to, &amount);

        let ttl = Self::ttl_ledgers(&cfg);
        env.storage().temporary().set(&spent_key, &(spent + amount));
        env.storage().temporary().extend_ttl(&spent_key, ttl, ttl);
        env.storage().temporary().set(&pick_key, &politician);
        env.storage().temporary().extend_ttl(&pick_key, ttl, ttl);

        // A receipt the indexer uses to tell front-door donations from coins
        // left on the steps (direct `W` payments that bypassed this function).
        env.events().publish(
            (symbol_short!("donate"), cycle, citizen),
            (politician, ministry, amount),
        );
        Ok(())
    }

    /// Admin pays out from the pot. The only global rules the chain can
    /// enforce: who may call it, and that it cannot exceed the balance
    /// (the token enforces that).
    pub fn payout(env: Env, to: Address, amount: i128) -> Result<(), Error> {
        let cfg = Self::config(env.clone())?;
        cfg.admin.require_auth();
        if amount <= 0 {
            return Err(Error::BadAmount);
        }
        token::TokenClient::new(&env, &cfg.token).transfer(
            &env.current_contract_address(),
            &MuxedAddress::from(to.clone()),
            &amount,
        );
        env.events()
            .publish((symbol_short!("payout"), to), amount);
        Ok(())
    }

    /// Ask the Town Hall who is winning. It cannot tell you. Read the events.
    pub fn standings(_env: Env) -> Result<(), Error> {
        Err(Error::TheTownHallDoesNotKnow)
    }

    fn cycle_for(env: &Env, cfg: &Config) -> u64 {
        let now = env.ledger().timestamp();
        if now < cfg.cycle_start || cfg.cycle_len == 0 {
            return 0;
        }
        (now - cfg.cycle_start) / cfg.cycle_len
    }

    fn ministry_of(cfg: &Config, politician: u64) -> Result<u32, Error> {
        if politician == 0 || cfg.ministry_size == 0 {
            return Err(Error::UnknownPolitician);
        }
        let ministry = politician / cfg.ministry_size;
        if ministry >= cfg.ministries as u64 {
            return Err(Error::UnknownPolitician);
        }
        Ok(ministry as u32)
    }

    fn ttl_ledgers(cfg: &Config) -> u32 {
        let per_cycle = (cfg.cycle_len / LEDGERS_PER_SECOND_INV) as u32;
        per_cycle.saturating_add(TTL_BUFFER_LEDGERS).max(16)
    }
}

#[cfg(test)]
mod test;
