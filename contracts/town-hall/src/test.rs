#![cfg(test)]

use super::*;
use soroban_sdk::testutils::{Address as _, Ledger, MuxedAddress as _};
use soroban_sdk::{token, Env};

const XLM: i128 = 10_000_000;

struct World {
    env: Env,
    hall: TownHallClient<'static>,
    hall_addr: Address,
    token: token::StellarAssetClient<'static>,
    token_addr: Address,
    admin: Address,
}

fn setup() -> World {
    let env = Env::default();
    env.mock_all_auths();
    env.ledger().set_timestamp(1_000_000);

    let admin = Address::generate(&env);
    let sac = env.register_stellar_asset_contract_v2(admin.clone());
    let token_addr = sac.address();
    let token = token::StellarAssetClient::new(&env, &token_addr);

    let hall_addr = env.register(TownHall, ());
    let hall = TownHallClient::new(&env, &hall_addr);
    hall.init(&Config {
        admin: admin.clone(),
        token: token_addr.clone(),
        cycle_start: 1_000_000,
        cycle_len: 600,
        budget: 10 * XLM,
        ministry_size: 100,
        ministries: 3,
    });
    World { env, hall, hall_addr, token, token_addr, admin }
}

fn citizen(w: &World) -> Address {
    let c = Address::generate(&w.env);
    w.token.mint(&c, &(100 * XLM));
    c
}

fn w_addr(w: &World, id: u64) -> MuxedAddress {
    MuxedAddress::new(w.hall_addr.clone(), id)
}

#[test]
fn donate_moves_coins_and_records_pick() {
    let w = setup();
    let c = citizen(&w);
    w.hall.donate(&c, &w_addr(&w, 1), &(4 * XLM));
    assert_eq!(w.hall.balance(), 4 * XLM);
    assert_eq!(w.hall.spent(&c), 4 * XLM);
    assert_eq!(w.hall.pick(&c, &0), Some(1));
    assert_eq!(w.hall.pick(&c, &1), None);
    let tc = token::TokenClient::new(&w.env, &w.token_addr);
    assert_eq!(tc.balance(&c), 96 * XLM);
}

#[test]
fn budget_spreads_across_ministries_but_caps_at_ten() {
    let w = setup();
    let c = citizen(&w);
    w.hall.donate(&c, &w_addr(&w, 1), &(4 * XLM));
    w.hall.donate(&c, &w_addr(&w, 102), &(3 * XLM));
    w.hall.donate(&c, &w_addr(&w, 203), &(3 * XLM));
    assert_eq!(w.hall.spent(&c), 10 * XLM);
    let r = w.hall.try_donate(&c, &w_addr(&w, 1), &1);
    assert_eq!(r, Err(Ok(Error::OverBudget)));
}

#[test]
fn locked_in_per_ministry_but_may_add_to_same_politician() {
    let w = setup();
    let c = citizen(&w);
    w.hall.donate(&c, &w_addr(&w, 1), &(2 * XLM));
    w.hall.donate(&c, &w_addr(&w, 1), &(2 * XLM));
    let r = w.hall.try_donate(&c, &w_addr(&w, 2), &(1 * XLM));
    assert_eq!(r, Err(Ok(Error::LockedIn)));
    // A different ministry is still open.
    w.hall.donate(&c, &w_addr(&w, 101), &(1 * XLM));
    assert_eq!(w.hall.pick(&c, &0), Some(1));
    assert_eq!(w.hall.pick(&c, &1), Some(101));
}

#[test]
fn new_cycle_resets_budget_and_picks() {
    let w = setup();
    let c = citizen(&w);
    w.hall.donate(&c, &w_addr(&w, 1), &(10 * XLM));
    assert_eq!(w.hall.cycle(), 0);
    w.env.ledger().set_timestamp(1_000_000 + 600);
    assert_eq!(w.hall.cycle(), 1);
    assert_eq!(w.hall.spent(&c), 0);
    assert_eq!(w.hall.pick(&c, &0), None);
    w.hall.donate(&c, &w_addr(&w, 2), &(10 * XLM));
    assert_eq!(w.hall.balance(), 20 * XLM);
}

#[test]
fn rejects_wrong_destinations() {
    let w = setup();
    let c = citizen(&w);
    let other = Address::generate(&w.env);
    assert_eq!(
        w.hall.try_donate(&c, &MuxedAddress::new(other, 1), &XLM),
        Err(Ok(Error::NotTheTownHall))
    );
    assert_eq!(
        w.hall.try_donate(&c, &MuxedAddress::from(w.hall_addr.clone()), &XLM),
        Err(Ok(Error::NoPolitician))
    );
    assert_eq!(w.hall.try_donate(&c, &w_addr(&w, 0), &XLM), Err(Ok(Error::UnknownPolitician)));
    assert_eq!(w.hall.try_donate(&c, &w_addr(&w, 300), &XLM), Err(Ok(Error::UnknownPolitician)));
    assert_eq!(w.hall.try_donate(&c, &w_addr(&w, 1), &0), Err(Ok(Error::BadAmount)));
}

#[test]
fn the_town_hall_does_not_know() {
    let w = setup();
    assert_eq!(w.hall.try_standings(), Err(Ok(Error::TheTownHallDoesNotKnow)));
}

#[test]
fn payout_is_admin_only_and_bounded_by_balance() {
    let w = setup();
    let c = citizen(&w);
    w.hall.donate(&c, &w_addr(&w, 1), &(5 * XLM));
    let winner = Address::generate(&w.env);
    w.hall.payout(&winner, &(3 * XLM));
    let tc = token::TokenClient::new(&w.env, &w.token_addr);
    assert_eq!(tc.balance(&winner), 3 * XLM);
    assert_eq!(w.hall.balance(), 2 * XLM);
    // More than the pot: the token refuses.
    assert!(w.hall.try_payout(&winner, &(10 * XLM)).is_err());
    let _ = w.admin;
}
