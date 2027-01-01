//! Equity calculations and relative analysis.

use std::collections::HashMap;
use std::io::BufRead;

use flate2::read::GzDecoder;
use rayon::prelude::*;
use rustfft::{num_complex::Complex, FftPlanner};
use statrs::distribution::{ContinuousCDF, Normal};
#[cfg(feature = "wasm")]
use wasm_bindgen::prelude::*;
#[cfg(feature = "wasm")]
use wasm_bindgen::JsCast;
#[cfg(feature = "wasm")]
use wasm_bindgen::JsValue;

use crate::card::{Card, Hand};
use crate::errors::PokercraftLocalError;
use crate::evaluator::{CardSet, HandStrength};

/// Result of single equity calculation.
#[cfg_attr(feature = "wasm", wasm_bindgen)]
#[derive(Debug, Clone)]
pub struct EquityResult {
    /// `wins[i][c]` is number of `i`-th player wins
    /// with `c` other players having the same rank.
    wins: Vec<Vec<u64>>,
    /// `loses[i]` is number of `i`-th player loses.
    loses: Vec<u64>,
}

/// The most hands `EquityResult::new` accepts: 23 hands and a full board use 51 cards.
const MAX_PLAYERS: usize = 23;

/// Win and lose counts, added up over boards.
struct Tally {
    /// `wins[i][c]`: player `i` won with `c` other players tied.
    wins: Vec<Vec<u64>>,
    loses: Vec<u64>,
}

impl Tally {
    fn new(num_players: usize) -> Self {
        Self {
            wins: vec![vec![0; num_players]; num_players],
            loses: vec![0; num_players],
        }
    }

    fn merge(mut self, other: Tally) -> Tally {
        for (mine, theirs) in self.wins.iter_mut().zip(&other.wins) {
            for (a, b) in mine.iter_mut().zip(theirs) {
                *a += b;
            }
        }
        for (a, b) in self.loses.iter_mut().zip(&other.loses) {
            *a += b;
        }
        self
    }

    /// Counts one complete board. `board` and `holes` are card bit masks.
    fn add_board(&mut self, board: u64, holes: &[u64]) {
        let mut strengths = [0u32; MAX_PLAYERS];
        for (strength, &hole) in strengths.iter_mut().zip(holes) {
            // Seven distinct cards: `new` rejects any card given twice.
            *strength = HandStrength::evaluate_unchecked(CardSet::from_bits(board | hole)).raw();
        }
        let strengths = &strengths[..holes.len()];
        let best = *strengths.iter().max().expect("at least one player");
        let winners = strengths.iter().filter(|&&s| s == best).count();
        for (i, &strength) in strengths.iter().enumerate() {
            if strength == best {
                self.wins[i][winners - 1] += 1;
            } else {
                self.loses[i] += 1;
            }
        }
    }
}

/// Calls `visit(chosen, next)` for every way to add `k` cards from `cards[start..]` to the
/// bit mask `chosen`; `next` is the index after the last card added.
fn for_each_combination<F: FnMut(u64, usize)>(
    cards: &[u64],
    start: usize,
    k: usize,
    chosen: u64,
    visit: &mut F,
) {
    if k == 0 {
        visit(chosen, start);
        return;
    }
    for i in start..cards.len() {
        if cards.len() - i < k {
            break;
        }
        for_each_combination(cards, i + 1, k - 1, chosen | cards[i], visit);
    }
}

impl EquityResult {
    /// Create a new `EquityResult` by calculating the win/loss
    /// counts for the given player and community cards.
    ///
    /// Every way to complete the board is counted exactly. With `parallel_calculation`, the
    /// boards are split by their first dealt cards and the pieces run on rayon's thread pool.
    pub fn new(
        cards_people: Vec<Hand>,
        cards_community: Vec<Card>,
        parallel_calculation: bool,
    ) -> Result<Self, PokercraftLocalError> {
        if cards_community.len() > 5 {
            return Err(PokercraftLocalError::GeneralError(
                "Too many community cards; Should have at most 5 cards".to_string(),
            ));
        } else if cards_people.is_empty() {
            return Err(PokercraftLocalError::GeneralError(
                "No player cards given".to_string(),
            ));
        } else if cards_people.len() > MAX_PLAYERS {
            return Err(PokercraftLocalError::GeneralError(
                "Too many players; Should have at most 23 players".to_string(),
            ));
        }

        let holes: Vec<u64> = cards_people
            .iter()
            .map(|(c1, c2)| c1.bit() | c2.bit())
            .collect();
        let community = CardSet::from_cards(&cards_community).bits();
        let used = holes.iter().fold(community, |acc, hole| acc | hole);
        if used.count_ones() as usize != 2 * cards_people.len() + cards_community.len() {
            return Err(PokercraftLocalError::GeneralError(
                "The same card is given more than once".to_string(),
            ));
        }
        let remaining: Vec<u64> = Card::all()
            .iter()
            .map(Card::bit)
            .filter(|bit| used & bit == 0)
            .collect();
        let to_deal = 5 - cards_community.len();
        let num_players = cards_people.len();

        let tally = if parallel_calculation && to_deal >= 2 {
            // Split on the first one or two dealt cards: enough pieces to keep every thread
            // busy, each with enough boards to be worth sending to a thread.
            let depth = (to_deal - 1).min(2);
            let mut prefixes = Vec::new();
            for_each_combination(&remaining, 0, depth, community, &mut |chosen, next| {
                prefixes.push((chosen, next))
            });
            prefixes
                .into_par_iter()
                .map(|(chosen, next)| {
                    let mut tally = Tally::new(num_players);
                    for_each_combination(
                        &remaining,
                        next,
                        to_deal - depth,
                        chosen,
                        &mut |board, _| tally.add_board(board, &holes),
                    );
                    tally
                })
                .reduce(|| Tally::new(num_players), Tally::merge)
        } else {
            let mut tally = Tally::new(num_players);
            for_each_combination(&remaining, 0, to_deal, community, &mut |board, _| {
                tally.add_board(board, &holes)
            });
            tally
        };

        Ok(Self {
            wins: tally.wins,
            loses: tally.loses,
        })
    }

    /// Get the equity of the given player index (0-based).
    pub fn get_equity(&self, player_index: usize) -> Result<f64, PokercraftLocalError> {
        if player_index >= self.wins.len() {
            return Err(PokercraftLocalError::GeneralError(
                "Player index out of range".to_string(),
            ));
        }
        let total_wins: u64 = self.wins[player_index].iter().sum();
        let total_games: u64 = total_wins + self.loses[player_index];
        if total_games == 0 {
            Err(PokercraftLocalError::GeneralError(
                "No games played; Cannot calculate equity".to_string(),
            ))
        } else {
            Ok(self.wins[player_index]
                .iter()
                .enumerate()
                .fold(0.0, |acc, (ties, &count)| {
                    acc + (count as f64) / ((ties + 1) as f64)
                })
                / (total_games as f64))
        }
    }

    /// Get the (win/tie counts, lose count)
    /// of the given player index (0-based).
    /// The structure of return values are exactly same as
    /// `self.wins[player_index]` and `self.loses[player_index]`.
    pub fn get_winlosses(
        &self,
        player_index: usize,
    ) -> Result<(Vec<u64>, u64), PokercraftLocalError> {
        if player_index >= self.wins.len() {
            return Err(PokercraftLocalError::GeneralError(
                "Player index out of range".to_string(),
            ));
        }
        Ok((self.wins[player_index].clone(), self.loses[player_index]))
    }
}

#[cfg(feature = "wasm")]
#[wasm_bindgen]
impl EquityResult {
    /// Create a new EquityResult by calculating equities.
    /// `hands` is an array of card string pairs, e.g., [["As", "Kh"], ["Qd", "Jc"]]
    /// `community` is an array of card strings, e.g., ["2c", "3d", "4h"]
    #[wasm_bindgen(constructor)]
    pub fn new_wasm(
        hands: js_sys::Array,
        community: js_sys::Array,
    ) -> Result<EquityResult, JsValue> {
        // Parse hands
        let mut cards_people: Vec<Hand> = Vec::new();
        for hand in hands.iter() {
            let hand_arr: js_sys::Array = hand
                .dyn_into()
                .map_err(|_| JsValue::from_str("Each hand must be an array"))?;
            if hand_arr.length() != 2 {
                return Err(JsValue::from_str("Each hand must have exactly 2 cards"));
            }
            let card1_str: String = hand_arr
                .get(0)
                .as_string()
                .ok_or_else(|| JsValue::from_str("Card must be a string"))?;
            let card2_str: String = hand_arr
                .get(1)
                .as_string()
                .ok_or_else(|| JsValue::from_str("Card must be a string"))?;
            let card1 = Card::try_from(card1_str.as_str())
                .map_err(|e| JsValue::from_str(&e.to_string()))?;
            let card2 = Card::try_from(card2_str.as_str())
                .map_err(|e| JsValue::from_str(&e.to_string()))?;
            cards_people.push((card1, card2));
        }

        // Parse community cards
        let mut cards_community: Vec<Card> = Vec::new();
        for card in community.iter() {
            let card_str: String = card
                .as_string()
                .ok_or_else(|| JsValue::from_str("Community card must be a string"))?;
            let card =
                Card::try_from(card_str.as_str()).map_err(|e| JsValue::from_str(&e.to_string()))?;
            cards_community.push(card);
        }

        // Calculate equity (non-parallel for WASM single-threaded environment)
        Self::new(cards_people, cards_community, false)
            .map_err(|e| JsValue::from_str(&e.to_string()))
    }

    /// Get the equity of the given player index (0-based).
    #[wasm_bindgen(js_name = getEquity)]
    pub fn get_equity_wasm(&self, player_index: usize) -> Result<f64, JsValue> {
        self.get_equity(player_index)
            .map_err(|e| JsValue::from_str(&e.to_string()))
    }

    /// Check if the given player index (0-based) has never lost in all scenarios.
    #[wasm_bindgen(js_name = neverLost)]
    pub fn never_lost_wasm(&self, player_index: usize) -> Result<bool, JsValue> {
        if player_index >= self.wins.len() {
            return Err(JsValue::from_str("Player index out of range"));
        }
        Ok(self.loses[player_index] == 0)
    }
}

/// Preflop equity cache for heads-up situations.
#[cfg_attr(feature = "wasm", wasm_bindgen)]
pub struct HUPreflopEquityCache {
    /// `{(card_a1, card_a2), (card_b1, card_b2)): (P1 win, P2 win, tie)}`
    cache: HashMap<(Hand, Hand), (u64, u64, u64)>,
}

impl HUPreflopEquityCache {
    /// Create a `HUPreflopEquityCache` from pre-computed cache file.
    /// Followings are line examples:
    /// - `TsQh vs QsTd = 1376857 31189 304258`
    /// - `6sTh vs 9s8d = 940755 738123 33426`
    pub fn new(path: &std::path::Path) -> Result<Self, PokercraftLocalError> {
        let file = std::fs::OpenOptions::new().read(true).open(path)?;
        let decoder = GzDecoder::new(file);
        let reader = std::io::BufReader::new(decoder);
        let mut cache: HashMap<(Hand, Hand), (u64, u64, u64)> = HashMap::new();
        for (i, line) in reader.lines().enumerate() {
            let line: String = line?;
            let parts = line.trim().split_whitespace().collect::<Vec<_>>();
            if parts.len() != 7 {
                return Err(PokercraftLocalError::GeneralError(format!(
                    "Invalid format in cache file line {}: {}",
                    i + 1,
                    line
                )));
            } else if parts[1] != "vs" {
                return Err(PokercraftLocalError::GeneralError(format!(
                    "Invalid format (\"vs\" not present) in cache file line {}: {}",
                    i + 1,
                    line
                )));
            } else if parts[3] != "=" {
                return Err(PokercraftLocalError::GeneralError(format!(
                    "Invalid format (\"=\" not present) in cache file line {}: {}",
                    i + 1,
                    line
                )));
            } else if parts[0].len() != 4 || parts[2].len() != 4 {
                return Err(PokercraftLocalError::GeneralError(format!(
                    "Invalid hand format in cache file line {}: {}",
                    i + 1,
                    line
                )));
            }

            let hand1_win_res = parts[4].parse::<u64>();
            let hand2_win_res = parts[5].parse::<u64>();
            let tie_res = parts[6].parse::<u64>();
            if let (Ok(hand1_win), Ok(hand2_win), Ok(tie)) = (hand1_win_res, hand2_win_res, tie_res)
            {
                let hand1 = (
                    Card::try_from(&parts[0][0..2])?,
                    Card::try_from(&parts[0][2..4])?,
                );
                let hand2 = (
                    Card::try_from(&parts[2][0..2])?,
                    Card::try_from(&parts[2][2..4])?,
                );
                for (other_keys, _is_swapped) in Self::possible_keys_l3(hand1, hand2) {
                    if cache.contains_key(&other_keys) {
                        return Err(PokercraftLocalError::GeneralError(format!(
                            "Duplicate entry in cache file line {}: {}",
                            i + 1,
                            line
                        )));
                    }
                }
                cache.insert((hand1, hand2), (hand1_win, hand2_win, tie));
            } else {
                return Err(PokercraftLocalError::GeneralError(format!(
                    "Invalid win/tie counts in cache file line {}: {}",
                    i + 1,
                    line
                )));
            }
        }
        Ok(Self { cache })
    }

    /// Possible Keys Layer 1: Get possible card pairs considering card-swap.
    /// There are 2 scenarios `(AB, BA)`.
    const fn possible_keys_l1(card1: Card, card2: Card) -> [Hand; 2] {
        [(card1, card2), (card2, card1)]
    }

    /// Possible Keys Layer 2: Get possible hand pairs considering player-swap on top of Layer 1.
    /// There are 2x2x2 = 8 scenarios `(AB, BA, A*B, BA*, AB*, B*A, A*B*, B*A*)`.
    /// The last boolean value indicates whether the hands are swapped.
    fn possible_keys_l2(
        (card_a1, card_a2): Hand,
        (card_b1, card_b2): Hand,
    ) -> [((Hand, Hand), bool); 8] {
        let mut result: [((Hand, Hand), bool); 8] = [Default::default(); 8];
        let mut idx: usize = 0;
        for hand_a in Self::possible_keys_l1(card_a1, card_a2) {
            for hand_b in Self::possible_keys_l1(card_b1, card_b2) {
                result[idx] = ((hand_a, hand_b), false);
                idx += 1;
                result[idx] = ((hand_b, hand_a), true);
                idx += 1;
            }
        }
        result
    }

    /// Possible Keys Layer 3: Get possible hand pairs considering suit symmetries on top of Layer 2.
    /// There are 8x24 = 192 scenarios in total.
    /// The last boolean value indicates whether the hands are swapped.
    pub fn possible_keys_l3(
        (card_a1, card_a2): Hand,
        (card_b1, card_b2): Hand,
    ) -> [((Hand, Hand), bool); 8 * 24] {
        let mut result: [((Hand, Hand), bool); 8 * 24] = [Default::default(); 8 * 24];
        let mut idx: usize = 0;
        for [card_a1, card_a2, card_b1, card_b2] in
            crate::card::all_canonical_symmetries(&[card_a1, card_a2, card_b1, card_b2])
        {
            for ((sym_hand_a, sym_hand_b), swapped) in
                Self::possible_keys_l2((card_a1, card_a2), (card_b1, card_b2))
            {
                result[idx] = ((sym_hand_a, sym_hand_b), swapped);
                idx += 1;
            }
        }
        result
    }

    /// Get the equity from the cache.
    pub fn get_winlose(
        &self,
        hand1: (Card, Card),
        hand2: (Card, Card),
    ) -> Result<(u64, u64, u64), PokercraftLocalError> {
        for ((possible_hand1, possible_hand2), is_swapped) in Self::possible_keys_l3(hand1, hand2) {
            if let Some(&(win1, win2, tie)) = self.cache.get(&(possible_hand1, possible_hand2)) {
                return if is_swapped {
                    Ok((win2, win1, tie))
                } else {
                    Ok((win1, win2, tie))
                };
            }
        }
        Err(PokercraftLocalError::GeneralError(format!(
            "No cache entry found for the given hands {}{} vs {}{}",
            hand1.0, hand1.1, hand2.0, hand2.1
        )))
    }
}

#[cfg(feature = "wasm")]
impl HUPreflopEquityCache {
    /// Create a `HUPreflopEquityCache` from gzip-compressed cache bytes.
    pub fn from_gzip_bytes(bytes: &[u8]) -> Result<Self, PokercraftLocalError> {
        let decoder = GzDecoder::new(bytes);
        let reader = std::io::BufReader::new(decoder);
        let mut cache: HashMap<(Hand, Hand), (u64, u64, u64)> = HashMap::new();

        for (i, line) in reader.lines().enumerate() {
            let line: String = line?;
            let parts = line.trim().split_whitespace().collect::<Vec<_>>();
            if parts.len() != 7 {
                return Err(PokercraftLocalError::GeneralError(format!(
                    "Invalid format in cache line {}: {}",
                    i + 1,
                    line
                )));
            } else if parts[1] != "vs" || parts[3] != "=" {
                return Err(PokercraftLocalError::GeneralError(format!(
                    "Invalid format in cache line {}: {}",
                    i + 1,
                    line
                )));
            } else if parts[0].len() != 4 || parts[2].len() != 4 {
                return Err(PokercraftLocalError::GeneralError(format!(
                    "Invalid hand format in cache line {}: {}",
                    i + 1,
                    line
                )));
            }

            let hand1_win_res = parts[4].parse::<u64>();
            let hand2_win_res = parts[5].parse::<u64>();
            let tie_res = parts[6].parse::<u64>();
            if let (Ok(hand1_win), Ok(hand2_win), Ok(tie)) = (hand1_win_res, hand2_win_res, tie_res)
            {
                let hand1 = (
                    Card::try_from(&parts[0][0..2])?,
                    Card::try_from(&parts[0][2..4])?,
                );
                let hand2 = (
                    Card::try_from(&parts[2][0..2])?,
                    Card::try_from(&parts[2][2..4])?,
                );
                cache.insert((hand1, hand2), (hand1_win, hand2_win, tie));
            } else {
                return Err(PokercraftLocalError::GeneralError(format!(
                    "Invalid win/tie counts in cache line {}: {}",
                    i + 1,
                    line
                )));
            }
        }
        Ok(Self { cache })
    }
}

#[cfg(feature = "wasm")]
#[wasm_bindgen]
impl HUPreflopEquityCache {
    /// Create a HUPreflopEquityCache from gzip-compressed bytes (Uint8Array).
    #[wasm_bindgen(constructor)]
    pub fn new_wasm(bytes: &[u8]) -> Result<HUPreflopEquityCache, JsValue> {
        Self::from_gzip_bytes(bytes).map_err(|e| JsValue::from_str(&e.to_string()))
    }

    /// Get the equity for player 1 given two hands.
    /// Returns the equity as a float between 0.0 and 1.0.
    /// Handles all suit symmetries automatically.
    #[wasm_bindgen(js_name = getEquity)]
    pub fn get_equity_wasm(
        &self,
        hand1_card1: &str,
        hand1_card2: &str,
        hand2_card1: &str,
        hand2_card2: &str,
    ) -> Result<f64, JsValue> {
        let h1c1 = Card::try_from(hand1_card1).map_err(|e| JsValue::from_str(&e.to_string()))?;
        let h1c2 = Card::try_from(hand1_card2).map_err(|e| JsValue::from_str(&e.to_string()))?;
        let h2c1 = Card::try_from(hand2_card1).map_err(|e| JsValue::from_str(&e.to_string()))?;
        let h2c2 = Card::try_from(hand2_card2).map_err(|e| JsValue::from_str(&e.to_string()))?;

        let (win1, win2, tie) = self
            .get_winlose((h1c1, h1c2), (h2c1, h2c2))
            .map_err(|e| JsValue::from_str(&e.to_string()))?;

        let total = (win1 + win2 + tie) as f64;
        Ok((win1 as f64 + tie as f64 * 0.5) / total)
    }
}

/// Luck scores of a set of all-in results: how far the results ran from what the equities
/// promised, each as a standard normal quantile (a z-score; `+2` is a result only about 2.3% of
/// the ways the cards could have run would beat).
///
/// The number of all-ins won, `W`, is a whole number, so many runs of the cards tie with any
/// result, and "the share of runs that did no better than you" is a range, not one number:
/// - `lower` counts every tie as having done better than you: `Pr(W < w)`.
/// - `upper` counts every tie as having done worse: `Pr(W <= w)`. This was the only score before.
/// - `middle` counts half of them each way, `Pr(W < w) + Pr(W = w) / 2` (the mid-p value). It sits
///   near 0 for a result on expectation (0 up to rounding when the chances are symmetric, as 5 of
///   10 coinflips are). Winning every all-in, or losing every one, does not make it infinite, as it
///   does `upper` or `lower`.
///
/// Each is infinite once its probability is within floating-point noise (about 1e-15) of 0 or 1:
/// `lower` is -inf when nothing could have done worse, `upper` +inf when nothing could have done
/// better, and all three are infinite for a result rarer than about 1 in 10^15 (losing 30
/// all-ins at 70%, say).
///
/// A split (a fractional result, like half of a chopped pot) falls between whole win counts.
/// Instead of rounding the total down, which made a hair under a whole number lose a whole win,
/// each whole count is spread evenly over the half win either side of it: the scores of a
/// fractional total fall between those of its neighbours, and for a whole total they are exactly
/// the three above.
#[cfg_attr(feature = "wasm", wasm_bindgen)]
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct LuckScores {
    /// Every tie counted as having done better than you: the least flattering reading.
    #[cfg_attr(feature = "wasm", wasm_bindgen(readonly))]
    pub lower: f64,
    /// Half of the ties counted each way: the score to show.
    #[cfg_attr(feature = "wasm", wasm_bindgen(readonly))]
    pub middle: f64,
    /// Every tie counted as having done worse than you: the most flattering reading.
    #[cfg_attr(feature = "wasm", wasm_bindgen(readonly))]
    pub upper: f64,
    /// The "top X%" that goes with `middle`, from 0 to 1: the share of the ways the cards could
    /// have run that did better than you, counting half of the ties. It is the area of the
    /// standard normal curve above `middle`, taken before the conversion to a z-score, and a
    /// fractional total falls between its neighbours as the scores do. Good to about 1e-14, so
    /// it says nothing about how rare a result beyond that is.
    #[cfg_attr(feature = "wasm", wasm_bindgen(readonly))]
    pub tail: f64,
}

/// Luck calculator using equity values and results.
/// Results have two `f64` values: equity (0.0 ~ 1.0) and win/lose (0.0 ~ 1.0).
/// Win/lose is represented as `1.0` for win and `0.0` for lose.
/// If there are ties, use fractional values (e.g., `0.5` for a two-way tie).
#[cfg_attr(feature = "wasm", wasm_bindgen)]
#[derive(Debug, Clone)]
pub struct LuckCalculator {
    results: Vec<(f64, f64)>, // (equity, winlose: 0.0 ~ 1.0)
}

impl LuckCalculator {
    /// Create a new empty `LuckCalculator`.
    pub fn new() -> Self {
        LuckCalculator { results: vec![] }
    }

    /// Add a new result to the calculator.
    ///
    /// Both values must be within 0.0 ~ 1.0, and NaN is an error. Shares added up from several
    /// pots can miss 0 or 1 by a rounding error, so a miss of up to 1e-9 is allowed for.
    pub fn add_result(&mut self, equity: f64, actual: f64) -> Result<(), PokercraftLocalError> {
        const EPS: f64 = 1e-9;
        let valid = -EPS..=1.0 + EPS;
        if !valid.contains(&equity) {
            return Err(PokercraftLocalError::GeneralError(
                "Equity must be between 0.0 and 1.0".to_string(),
            ));
        } else if !valid.contains(&actual) {
            return Err(PokercraftLocalError::GeneralError(
                "Actual result must be between 0.0 and 1.0".to_string(),
            ));
        }
        let (equity, actual) = (equity.clamp(0.0, 1.0), actual.clamp(0.0, 1.0));
        if equity == 0.0 && actual > EPS {
            return Err(PokercraftLocalError::GeneralError(
                "Cannot win with 0% equity".to_string(),
            ));
        } else if equity == 1.0 && actual < 1.0 - EPS {
            return Err(PokercraftLocalError::GeneralError(
                "Cannot lose with 100% equity".to_string(),
            ));
        }
        self.results.push((equity, actual));
        Ok(())
    }

    /// Get an iterator over all equity values on both winning and losing.
    fn get_all_equity_iter<'a>(&'a self) -> impl Iterator<Item = &'a f64> {
        self.results.iter().map(|(equity, _actual)| equity)
    }

    /// Number of actual wincount.
    fn actual_wincount(&self) -> f64 {
        self.results
            .iter()
            .map(|(_equity, actual)| actual)
            .sum::<f64>()
    }

    /// The luck scores of the results (see [`LuckScores`]), or `None` without results.
    pub fn luck_scores(&self) -> Option<LuckScores> {
        let ps: Vec<f64> = self.get_all_equity_iter().copied().collect();
        if ps.is_empty() {
            return None;
        }
        let pmf = Self::poisson_binomial_pmf(&ps);
        let won = self.actual_wincount();
        let score = |t: f64| Self::gaussian_quantile(Self::smoothed_cdf(&pmf, t));
        Some(LuckScores {
            lower: score(won - 0.5),
            middle: score(won),
            upper: score(won + 0.5),
            tail: 1.0 - Self::smoothed_cdf(&pmf, won),
        })
    }

    /// `Pr(W + U <= t)`, where `pmf[k] = Pr(W = k)` and `U` is uniform on `[-1/2, 1/2]`: the win
    /// count with each whole number spread evenly over the half win either side of it.
    /// At `w + 1/2` this is `Pr(W <= w)`, at `w - 1/2` it is `Pr(W < w)`, and it is linear in
    /// between, so at `w` it is `Pr(W < w) + Pr(W = w) / 2`.
    fn smoothed_cdf(pmf: &[f64], t: f64) -> f64 {
        let shifted = t + 0.5;
        if shifted <= 0.0 {
            return 0.0;
        }
        let k = shifted.floor() as usize;
        if k >= pmf.len() {
            return 1.0;
        }
        let below: f64 = pmf[..k].iter().sum();
        (below + (shifted - k as f64) * pmf[k]).clamp(0.0, 1.0)
    }

    /// The standard normal quantile of `p`; infinite when `p` is within floating-point noise of 0
    /// or 1.
    fn gaussian_quantile(p: f64) -> f64 {
        const EPS: f64 = 1e-15;
        if p < EPS {
            f64::NEG_INFINITY
        } else if p < 1.0 - EPS {
            Normal::new(0.0, 1.0).unwrap().inverse_cdf(p)
        } else {
            f64::INFINITY
        }
    }

    /// Convolve two real-coefficient polynomials a and b.
    /// Returns coefficients of c(x) = a(x) * b(x).
    /// This implementation is provided by ChatGPT.
    fn convolve_real(a: &[f64], b: &[f64]) -> Vec<f64> {
        let need = a.len() + b.len() - 1;
        let mut n = 1usize;
        while n < need {
            n <<= 1;
        }

        let mut planner = FftPlanner::<f64>::new();
        let fft = planner.plan_fft_forward(n);
        let ifft = planner.plan_fft_inverse(n);

        // Pack as Complex<f64>
        let mut fa = vec![Complex { re: 0.0, im: 0.0 }; n];
        let mut fb = vec![Complex { re: 0.0, im: 0.0 }; n];
        for (i, &x) in a.iter().enumerate() {
            fa[i].re = x;
        }
        for (i, &x) in b.iter().enumerate() {
            fb[i].re = x;
        }

        // FFT
        fft.process(&mut fa);
        fft.process(&mut fb);

        // pointwise multiply
        for i in 0..n {
            fa[i] = fa[i] * fb[i];
        }

        // IFFT
        ifft.process(&mut fa);

        // normalize and extract real part
        let inv_n = 1.0 / (n as f64);
        let mut out = fa
            .iter()
            .take(need)
            .map(|z| z.re * inv_n)
            .collect::<Vec<_>>();

        // clean tiny negatives due to float noise
        for x in &mut out {
            if *x < 0.0 && *x > -1e-15 {
                *x = 0.0;
            }
        }
        out
    }

    /// Build the Poisson–Binomial PMF coefficients `f[k] = Pr(W = k)`
    /// using an FFT-based product tree.
    /// This implementation is provided by ChatGPT.
    fn poisson_binomial_pmf(ps: &[f64]) -> Vec<f64> {
        // start as a list of degree-1 polys: (1-p) + p x
        let mut polys: Vec<Vec<f64>> = ps.iter().map(|&p| vec![1.0 - p, p]).collect();

        // edge case: no trials
        if polys.is_empty() {
            return vec![1.0];
        }

        // Multiplying polynomials in pairs, building a binary tree
        while polys.len() > 1 {
            let mut next = Vec::with_capacity((polys.len() + 1) / 2);
            let mut i = 0;
            while i + 1 < polys.len() {
                let c = Self::convolve_real(&polys[i], &polys[i + 1]);
                next.push(c);
                i += 2;
            }
            if i < polys.len() {
                // odd one out, carry forward
                next.push(polys[i].clone());
            }
            polys = next;
        }

        // single polynomial remains: that's the pmf
        polys.pop().unwrap()
    }

    /// Calculate the upper-tail, lower-tail, and two-sided p-values
    fn tails_from_pmf(pmf: &[f64], w_obs: usize) -> (f64, f64, f64) {
        let n = pmf.len() - 1;
        assert!(w_obs <= n);
        let upper: f64 = pmf[w_obs..].iter().copied().sum(); // Pr(W >= w_obs)
        let lower: f64 = pmf[..=w_obs].iter().copied().sum(); // Pr(W <= w_obs)
        let two_sided = (2.0 * upper.min(lower)).min(1.0);
        (upper, lower, two_sided)
    }

    /// The public interface to get the tail p-values;
    /// Upper-tail, lower-tail, and two-sided p-values.
    pub fn tails(&self) -> Option<(f64, f64, f64)> {
        let ps: Vec<f64> = self.get_all_equity_iter().copied().collect();
        if ps.is_empty() {
            return None;
        }
        let pmf = Self::poisson_binomial_pmf(&ps);
        let w_obs = self.actual_wincount();
        Some(Self::tails_from_pmf(&pmf, w_obs as usize))
    }
}

#[cfg(feature = "wasm")]
#[wasm_bindgen]
impl LuckCalculator {
    /// Create a new empty LuckCalculator.
    #[wasm_bindgen(constructor)]
    pub fn new_wasm() -> Self {
        Self::new()
    }

    /// Add a new result to the calculator.
    #[wasm_bindgen(js_name = addResult)]
    pub fn add_result_wasm(&mut self, equity: f64, actual: f64) -> Result<(), JsValue> {
        self.add_result(equity, actual)
            .map_err(|e| JsValue::from_str(&e.to_string()))
    }

    /// The luck scores of the results: lower, middle and upper, and the tail that goes with the
    /// middle (see `LuckScores`).
    #[wasm_bindgen(js_name = luckScores)]
    pub fn luck_scores_wasm(&self) -> Result<LuckScores, JsValue> {
        self.luck_scores()
            .ok_or_else(|| JsValue::from_str("Cannot calculate Luck-score"))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Helper function to assert the equity results.
    fn assert_equity(
        cards_people: Vec<(Card, Card)>,
        cards_community: Vec<Card>,
        expected_equities: Vec<f64>,
    ) -> Result<(), PokercraftLocalError> {
        let equity = EquityResult::new(cards_people, cards_community, true)?;
        for (i, &expected) in expected_equities.iter().enumerate() {
            let actual = equity.get_equity(i)?;
            assert!((actual - expected).abs() < 1e-4);
        }
        Ok(())
    }

    #[test]
    fn test_equity() -> Result<(), PokercraftLocalError> {
        assert_equity(
            vec![
                ("As".try_into()?, "Ad".try_into()?),
                ("Ks".try_into()?, "Kd".try_into()?),
            ],
            vec![],
            vec![0.8236 + 0.0054 / 2.0, 0.1709 + 0.0054 / 2.0],
        )?;

        assert_equity(
            vec![
                ("Ac".try_into()?, "Kc".try_into()?),
                ("6h".try_into()?, "7h".try_into()?),
            ],
            vec!["9d".try_into()?, "Td".try_into()?, "Jd".try_into()?],
            vec![0.6495 + 0.0566 / 2.0, 0.2939 + 0.0566 / 2.0],
        )?;

        assert_equity(
            vec![
                ("Ac".try_into()?, "Kc".try_into()?),
                ("6h".try_into()?, "7h".try_into()?),
                ("Ts".try_into()?, "Th".try_into()?),
            ],
            vec!["9d".try_into()?, "Td".try_into()?, "Jd".try_into()?],
            vec![
                0.1318 + 0.0620 / 3.0,
                0.1030 + 0.0620 / 3.0,
                0.7032 + 0.0620 / 3.0,
            ],
        )?;
        Ok(())
    }

    /// Exact counts over all 1,712,304 boards, the same as the evaluator this replaced
    /// (`HandRank::find_best5`) gives.
    #[test]
    fn test_exact_counts() -> Result<(), PokercraftLocalError> {
        let hands = vec![
            ("As".try_into()?, "Ah".try_into()?),
            ("7c".try_into()?, "6c".try_into()?),
        ];
        for parallel in [false, true] {
            let result = EquityResult::new(hands.clone(), vec![], parallel)?;
            assert_eq!(result.get_winlosses(0)?, (vec![1_315_168, 5_499], 391_637));
            assert_eq!(result.get_winlosses(1)?, (vec![391_637, 5_499], 1_315_168));
        }
        Ok(())
    }

    /// Boards with 0 to 3 given cards, the ones that are split across threads. (With 4 or 5
    /// given, `parallel_calculation` runs the sequential loop.)
    #[test]
    fn test_parallel_matches_sequential() -> Result<(), PokercraftLocalError> {
        let hands: Vec<Hand> = vec![
            ("Ac".try_into()?, "Kc".try_into()?),
            ("6h".try_into()?, "7h".try_into()?),
            ("Ts".try_into()?, "Th".try_into()?),
        ];
        let boards: [&[&str]; 4] = [&[], &["9d"], &["9d", "Td"], &["9d", "Td", "Jd"]];
        for board in boards {
            let board = board
                .iter()
                .map(|&s| Card::try_from(s))
                .collect::<Result<Vec<_>, _>>()?;
            let sequential = EquityResult::new(hands.clone(), board.clone(), false)?;
            let parallel = EquityResult::new(hands.clone(), board, true)?;
            for i in 0..hands.len() {
                assert_eq!(sequential.get_winlosses(i)?, parallel.get_winlosses(i)?);
            }
        }
        Ok(())
    }

    /// Every board is counted once for each player, from 1 player up to the 23-player limit and
    /// for every number of given community cards.
    #[test]
    fn test_counts_every_board_once() -> Result<(), PokercraftLocalError> {
        let deck = Card::all();
        for players in [1, 2, 23] {
            let hands: Vec<Hand> = (0..players)
                .map(|p| (deck[2 * p], deck[2 * p + 1]))
                .collect();
            for given in 0..=5 {
                let community = deck[2 * players..2 * players + given].to_vec();
                let remaining = (52 - 2 * players - given) as u64;
                let to_deal = 5 - given as u64;
                let boards = (0..to_deal).fold(1, |acc, i| acc * (remaining - i) / (i + 1));
                for parallel in [false, true] {
                    let result = EquityResult::new(hands.clone(), community.clone(), parallel)?;
                    for i in 0..players {
                        let (wins, loses) = result.get_winlosses(i)?;
                        assert_eq!(wins.iter().sum::<u64>() + loses, boards);
                        if players == 1 {
                            assert_eq!(wins[0], boards);
                        }
                    }
                }
            }
        }
        Ok(())
    }

    #[test]
    fn test_rejects_duplicated_cards() -> Result<(), PokercraftLocalError> {
        let aces: Hand = ("As".try_into()?, "Ah".try_into()?);
        let shares_ace: Hand = ("As".try_into()?, "Kd".try_into()?);
        assert!(EquityResult::new(vec![aces, shares_ace], vec![], false).is_err());
        let on_board = vec!["Ah".try_into()?];
        assert!(EquityResult::new(vec![aces], on_board, false).is_err());
        let twice_on_board = vec!["2c".try_into()?, "2c".try_into()?];
        assert!(EquityResult::new(vec![aces], twice_on_board, false).is_err());
        Ok(())
    }

    fn assert_almost_equal(actual: f64, expected: f64) {
        assert!(
            (actual - expected).abs() < 1e-4,
            "Expected {} but got {}",
            expected,
            actual
        );
    }

    /// Asserts the lower, middle and upper luck scores (infinite ones by sign).
    fn assert_luck(calc: &LuckCalculator, lower: f64, middle: f64, upper: f64) {
        let scores = calc.luck_scores().unwrap();
        for (got, want) in [
            (scores.lower, lower),
            (scores.middle, middle),
            (scores.upper, upper),
        ] {
            if want.is_infinite() {
                assert_eq!(got, want);
            } else {
                assert_almost_equal(got, want);
            }
        }
    }

    #[test]
    fn test_tails() -> Result<(), PokercraftLocalError> {
        let mut luck_calc = LuckCalculator::new();
        luck_calc.add_result(0.3, 1.0)?;
        let (upper, lower, _) = luck_calc.tails().unwrap();
        assert_almost_equal(upper, 0.3);
        assert_almost_equal(lower, 1.0);
        // Pr(W < 1) = 0.7, Pr(W < 1) + Pr(W = 1) / 2 = 0.85, Pr(W <= 1) = 1.
        assert_luck(&luck_calc, 0.5244, 1.0364, f64::INFINITY);

        let mut luck_calc = LuckCalculator::new();
        luck_calc.add_result(0.2, 1.0)?;
        luck_calc.add_result(0.5, 0.0)?;
        let (upper, lower, _) = luck_calc.tails().unwrap();
        assert_almost_equal(upper, 0.6);
        assert_almost_equal(lower, 0.9);
        // Pr(W = k) = 0.4, 0.5, 0.1: 0.4, 0.65 and 0.9 at one win.
        assert_luck(&luck_calc, -0.2533, 0.3853, 1.2816);

        let mut luck_calc = LuckCalculator::new();
        luck_calc.add_result(0.2, 1.0)?;
        luck_calc.add_result(0.5, 0.0)?;
        luck_calc.add_result(0.8, 1.0)?;
        let (upper, lower, _) = luck_calc.tails().unwrap();
        assert_almost_equal(upper, 0.5);
        assert_almost_equal(lower, 0.92);
        // Pr(W = k) = 0.08, 0.42, 0.42, 0.08: 0.5, 0.71 and 0.92 at two wins.
        assert_luck(&luck_calc, 0.0, 0.5534, 1.4051);

        Ok(())
    }

    #[test]
    fn test_luck_scores() -> Result<(), PokercraftLocalError> {
        assert_eq!(LuckCalculator::new().luck_scores(), None);

        // Right on expectation: the middle is 0, the bounds either side of it.
        let mut luck_calc = LuckCalculator::new();
        for i in 0..10 {
            luck_calc.add_result(0.5, if i < 5 { 1.0 } else { 0.0 })?;
        }
        assert_luck(&luck_calc, -0.3135, 0.0, 0.3135);

        // One all-in lost at 10%: nothing does worse, so the lower bound is -inf, but the
        // upper bound reads it as lucky. The middle is a little unlucky.
        let mut luck_calc = LuckCalculator::new();
        luck_calc.add_result(0.1, 0.0)?;
        assert_luck(&luck_calc, f64::NEG_INFINITY, -0.1257, 1.2816);

        // Winning every all-in: only the upper bound is infinite.
        let mut luck_calc = LuckCalculator::new();
        luck_calc.add_result(0.8, 1.0)?;
        assert_luck(&luck_calc, -0.8416, 0.2533, f64::INFINITY);

        Ok(())
    }

    #[test]
    fn test_luck_tail() -> Result<(), PokercraftLocalError> {
        let tail = |results: &[(f64, f64)]| -> Result<f64, PokercraftLocalError> {
            let mut luck_calc = LuckCalculator::new();
            for &(equity, actual) in results {
                luck_calc.add_result(equity, actual)?;
            }
            Ok(luck_calc.luck_scores().unwrap().tail)
        };
        // Nothing beats a win at 30%, and half of that 30% counts.
        assert_almost_equal(tail(&[(0.3, 1.0)])?, 0.15);
        // Losing it: the 70% that tie count half, and the 30% that win in full.
        assert_almost_equal(tail(&[(0.3, 0.0)])?, 0.65);
        assert_almost_equal(tail(&[(0.5, 1.0), (0.5, 0.0)])?, 0.5);
        // Five coinflips won of five: z = 2.1539, whose tail a logistic curve puts at 2.5%.
        assert_almost_equal(tail(&[(0.5, 1.0); 5])?, 1.0 / 64.0);
        // A win and a half of two coinflips is halfway between one win and two.
        assert_almost_equal(tail(&[(0.5, 1.0), (0.5, 0.5)])?, 0.25);
        // Too rare to tell from 0, where the scores are infinite.
        let extreme = tail(&[(0.3, 1.0); 29])?;
        assert!((0.0..1e-14).contains(&extreme), "got {extreme}");
        Ok(())
    }

    #[test]
    fn test_add_result_allows_rounding_errors() -> Result<(), PokercraftLocalError> {
        let over: f64 = 9.0 / 28.0 + 18.0 / 28.0 + 1.0 / 28.0;
        let under: f64 = 0.6 + 0.3 + 0.1;
        assert!(over > 1.0 && under < 1.0);
        let mut luck_calc = LuckCalculator::new();
        luck_calc.add_result(0.5, over)?;
        luck_calc.add_result(1.0, under)?;
        luck_calc.add_result(over, 1.0)?;
        luck_calc.add_result(-1e-16, 1e-16)?;
        assert_eq!(
            luck_calc.results,
            [(0.5, 1.0), (1.0, under), (1.0, 1.0), (0.0, 1e-16)]
        );
        Ok(())
    }

    #[test]
    fn test_add_result_rejects_impossible_values() {
        for (equity, actual) in [
            (f64::NAN, 1.0),
            (0.5, f64::NAN),
            (f64::INFINITY, 1.0),
            (0.5, f64::INFINITY),
            (-0.1, 0.0),
            (1.1, 1.0),
            (0.5, -0.1),
            (0.5, 1.1),
            (0.0, 1.0),
            (1.0, 0.0),
        ] {
            let mut luck_calc = LuckCalculator::new();
            assert!(
                luck_calc.add_result(equity, actual).is_err(),
                "accepted equity {equity}, actual {actual}"
            );
            assert_eq!(luck_calc.luck_scores(), None);
        }
    }

    #[test]
    fn test_luck_scores_with_splits() -> Result<(), PokercraftLocalError> {
        // Two coinflips, Pr(W = k) = 0.25, 0.5, 0.25. A win and a half falls halfway between one
        // win and two: the middle is Pr(W <= 1) = 0.75, the bounds the middles of 1 and 2 wins.
        let mut luck_calc = LuckCalculator::new();
        luck_calc.add_result(0.5, 1.0)?;
        luck_calc.add_result(0.5, 0.5)?;
        assert_luck(&luck_calc, 0.0, 0.6745, 1.1503);

        // A total a hair under a whole number no longer loses a whole win. Four coinflips, two
        // of them split: two wins in all is right on expectation.
        let middle = |actual: f64| -> Result<f64, PokercraftLocalError> {
            let mut luck_calc = LuckCalculator::new();
            luck_calc.add_result(0.5, 1.0)?;
            luck_calc.add_result(0.5, 0.0)?;
            luck_calc.add_result(0.5, 0.5)?;
            luck_calc.add_result(0.5, actual)?;
            Ok(luck_calc.luck_scores().unwrap().middle)
        };
        assert!((middle(0.4999)? - middle(0.5)?).abs() < 1e-3);
        assert!((middle(0.5001)? - middle(0.5)?).abs() < 1e-3);
        assert_almost_equal(middle(0.5)?, 0.0);

        Ok(())
    }
}
