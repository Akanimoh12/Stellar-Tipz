// ── Credit score events ───────────────────────────────────────────────────────

/// Topics : `("credit", "updated")`
/// Data   : `(1, creator: Address, old_score: u32, new_score: u32)`
pub fn emit_credit_score_updated(env: &Env, creator: &Address, old_score: u32, new_score: u32) {
    env.events().publish(
        (symbol_short!("credit"), symbol_short!("updated")),
        (1u32, creator.clone(), old_score, new_score),
    );
}

/// Topics : `("streak", "milestone")`
/// Data   : `(1, supporter: Address, creator: Address, current: u32)`
pub fn emit_streak_milestone(env: &Env, supporter: &Address, creator: &Address, current: u32) {
    env.events().publish(
        (symbol_short!("streak"), symbol_short!("milestone")),
        (1u32, supporter.clone(), creator.clone(), current),
    );
}

/// Topics : `("streak", "reset")`
/// Data   : `(1, supporter: Address, creator: Address, lost_streak: u32)`
///
/// Emitted when a supporter's streak breaks (a gap in tipping causes the
/// current streak to reset back to 1). `lost_streak` is the length of the
/// streak that was broken, so off-chain indexers can show "lost a N-day
/// streak" without having to diff prior state themselves.
pub fn emit_streak_reset(env: &Env, supporter: &Address, creator: &Address, lost_streak: u32) {
    env.events().publish(
        (symbol_short!("streak"), symbol_short!("reset")),
        (1u32, supporter.clone(), creator.clone(), lost_streak),
    );
}

