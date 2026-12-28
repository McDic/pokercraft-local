//! Fast hand evaluation with bit masks.
//!
//! [`HandRank`](crate::card::HandRank) describes a hand in full (which pair, which kickers) and
//! is what to show to people. [`HandStrength`] only answers "which hand is better", but it does
//! so about 150 times faster (11 ns for 7 cards), which is what equity calculations need:
//! they compare hands on every possible board.
//!
//! Cards are bits in a `u64`, 16 bits per shape. From the four 13-bit rank masks, bitwise AND
//! and OR give the ranks held at least two, three or four times; a popcount finds flushes and a
//! shift-and finds straights. The best hand of 5 to 7 cards comes out in one pass, without
//! trying the 21 five-card subsets of 7 cards and without allocating.

use crate::card::{Card, CardNumber, CardShape};
use crate::errors::PokercraftLocalError;

/// The 13 rank bits of each of the four 16-bit shape lanes.
const VALID_BITS: u64 = 0x1FFF_1FFF_1FFF_1FFF;

impl Card {
    /// This card's bit in a [`CardSet`].
    pub const fn bit(&self) -> u64 {
        let shape = match self.shape {
            CardShape::Spade => 0,
            CardShape::Heart => 1,
            CardShape::Diamond => 2,
            CardShape::Club => 3,
        };
        1u64 << (shape * 16 + (self.number as u32 - CardNumber::Two as u32))
    }
}

/// A set of cards stored as a bit mask, 16 bits per shape (bit `number - 2` in each).
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Hash)]
pub struct CardSet(u64);

impl CardSet {
    pub const EMPTY: CardSet = CardSet(0);

    /// A set from a raw mask, such as an OR of [`Card::bit`]s. Bits that are not cards are
    /// dropped.
    pub const fn from_bits(bits: u64) -> CardSet {
        CardSet(bits & VALID_BITS)
    }

    pub fn from_cards(cards: &[Card]) -> CardSet {
        CardSet(cards.iter().fold(0, |bits, card| bits | card.bit()))
    }

    pub const fn bits(&self) -> u64 {
        self.0
    }

    pub const fn len(&self) -> u32 {
        self.0.count_ones()
    }

    pub const fn is_empty(&self) -> bool {
        self.0 == 0
    }

    pub const fn contains(&self, card: &Card) -> bool {
        self.0 & card.bit() != 0
    }

    pub const fn union(self, other: CardSet) -> CardSet {
        CardSet(self.0 | other.0)
    }

    /// The ranks held in one shape lane, as a 13-bit mask with bit 0 for the deuce.
    const fn lane(&self, lane: u32) -> u32 {
        ((self.0 >> (lane * 16)) & 0x1FFF) as u32
    }
}

/// How strong the best five-card hand is. A larger value is a better hand; equal values tie,
/// exactly as [`HandRank`](crate::card::HandRank) compares.
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Hash)]
pub struct HandStrength(u32);

impl HandStrength {
    /// The hand category: 0 high card, 1 one pair, 2 two pairs, 3 triple, 4 straight, 5 flush,
    /// 6 full house, 7 quads, 8 straight flush.
    pub const fn category(&self) -> u8 {
        (self.0 >> 20) as u8
    }

    /// A number that orders and ties exactly as the hands do, for use as a sort key.
    ///
    /// Only that order is promised, not how the number is built: it may change. (Today the
    /// category is in bit 20 and up, then up to five tie-break ranks of four bits each, most
    /// significant first.)
    pub const fn raw(&self) -> u32 {
        self.0
    }

    /// Evaluates the best five-card hand among 5 to 7 cards.
    ///
    /// # Panics
    ///
    /// If `cards` holds fewer than 5 or more than 7 cards.
    pub fn evaluate(cards: CardSet) -> HandStrength {
        assert!(
            (5..=7).contains(&cards.len()),
            "HandStrength::evaluate needs 5 to 7 cards, got {}",
            cards.len()
        );
        Self::evaluate_unchecked(cards)
    }

    /// [`evaluate`](Self::evaluate) without the card count check, for loops that already
    /// guarantee 5 to 7 cards (the check costs about 8% of an equity calculation). Any other
    /// count gives a meaningless result, though never undefined behaviour.
    pub(crate) fn evaluate_unchecked(cards: CardSet) -> HandStrength {
        debug_assert!((5..=7).contains(&cards.len()));
        let [s, h, d, c] = [0, 1, 2, 3].map(|lane| cards.lane(lane));

        // With at most seven cards, a flush rules out quads and full houses.
        for suited in [s, h, d, c] {
            if suited.count_ones() >= 5 {
                if let Some(top) = straight_top(suited) {
                    return pack(8, &[top]);
                }
                return pack(5, &top_ranks::<5>(suited));
            }
        }

        let any = s | h | d | c;
        let four = s & h & d & c;
        let three_plus = (s & h & d) | (s & h & c) | (s & d & c) | (h & d & c);
        let two_plus = (s & h) | (s & d) | (s & c) | (h & d) | (h & c) | (d & c);

        if four != 0 {
            let quad = highest(four);
            return pack(7, &[quad, highest(any & !(1 << quad))]);
        }
        if three_plus != 0 {
            let triple = highest(three_plus);
            let pairs = two_plus & !(1 << triple);
            if pairs != 0 {
                return pack(6, &[triple, highest(pairs)]);
            }
        }
        if let Some(top) = straight_top(any) {
            return pack(4, &[top]);
        }
        if three_plus != 0 {
            let triple = highest(three_plus);
            let [k1, k2] = top_ranks::<2>(any & !(1 << triple));
            return pack(3, &[triple, k1, k2]);
        }
        if two_plus != 0 {
            let high = highest(two_plus);
            let rest = two_plus & !(1 << high);
            if rest != 0 {
                let low = highest(rest);
                let kicker = highest(any & !(1 << high) & !(1 << low));
                return pack(2, &[high, low, kicker]);
            }
            let [k1, k2, k3] = top_ranks::<3>(any & !(1 << high));
            return pack(1, &[high, k1, k2, k3]);
        }
        pack(0, &top_ranks::<5>(any))
    }

    /// Evaluates the best five-card hand among 5 to 7 cards, or returns an error if there are
    /// fewer than 5 or more than 7, or if a card is given twice.
    pub fn evaluate_cards(cards: &[Card]) -> Result<HandStrength, PokercraftLocalError> {
        let set = CardSet::from_cards(cards);
        if set.len() as usize != cards.len() {
            return Err(PokercraftLocalError::GeneralError(
                "The same card is given more than once".to_string(),
            ));
        } else if !(5..=7).contains(&cards.len()) {
            return Err(PokercraftLocalError::GeneralError(format!(
                "Needs 5 to 7 cards to evaluate a hand, got {}",
                cards.len()
            )));
        }
        Ok(Self::evaluate(set))
    }
}

fn pack(category: u32, ranks: &[u32]) -> HandStrength {
    let mut value = category << 20;
    for (i, rank) in ranks.iter().enumerate() {
        value |= rank << (16 - 4 * i);
    }
    HandStrength(value)
}

fn highest(mask: u32) -> u32 {
    31 - mask.leading_zeros()
}

/// The `N` highest ranks in `mask`, highest first.
fn top_ranks<const N: usize>(mask: u32) -> [u32; N] {
    let mut out = [0; N];
    let mut rest = mask;
    for slot in out.iter_mut() {
        if rest == 0 {
            break;
        }
        let rank = highest(rest);
        *slot = rank;
        rest &= !(1 << rank);
    }
    out
}

/// The rank of the top card of the highest straight in a 13-bit rank mask, if any.
fn straight_top(mask: u32) -> Option<u32> {
    // Shift so that bit 0 is a low ace, then look for five consecutive bits.
    let m = (mask << 1) | ((mask >> 12) & 1);
    let runs = m & (m >> 1) & (m >> 2) & (m >> 3) & (m >> 4);
    (runs != 0).then(|| highest(runs) + 3)
}

#[cfg(test)]
mod tests {
    use rand::rngs::StdRng;
    use rand::seq::SliceRandom;
    use rand::SeedableRng;

    use super::*;
    use crate::card::HandRank;
    use crate::errors::PokercraftLocalError;

    fn strength(cards: &str) -> Result<HandStrength, PokercraftLocalError> {
        let cards = cards
            .split_whitespace()
            .map(Card::try_from)
            .collect::<Result<Vec<_>, _>>()?;
        HandStrength::evaluate_cards(&cards)
    }

    #[test]
    fn test_card_bits_are_distinct() {
        let all = Card::all();
        let bits = all.iter().fold(0u64, |acc, card| {
            assert_eq!(acc & card.bit(), 0, "{card} shares a bit");
            acc | card.bit()
        });
        assert_eq!(bits, VALID_BITS);
        assert_eq!(CardSet::from_cards(&all).len(), 52);
    }

    #[test]
    fn test_known_hands() -> Result<(), PokercraftLocalError> {
        assert_eq!(strength("As Ks Qs Js Ts 2d 3c")?.category(), 8);
        assert_eq!(strength("Ah 2h 3h 4h 5h Kd Kc")?.category(), 8);
        assert!(strength("Ah 2h 3h 4h 5h")? < strength("2h 3h 4h 5h 6h")?);
        assert_eq!(strength("9c 9d 9h 9s 2c 3d 4h")?.category(), 7);
        assert_eq!(strength("Ac Ad Ah Kc Kd Ks 2h")?.category(), 6);
        assert!(strength("Ac Ad Ah Kc Kd")? > strength("Kc Kd Kh Ac Ad")?);
        assert_eq!(strength("2c 7c 9c Jc Kc Ad Ah")?.category(), 5);
        assert_eq!(strength("Ad 2c 3h 4s 5d Kc Kd")?.category(), 4);
        assert!(strength("Ad 2c 3h 4s 5d")? < strength("2c 3h 4s 5d 6c")?);
        assert_eq!(strength("7c 7d 7h Kc 2d 9s 4h")?.category(), 3);
        // A third pair still counts as the kicker of two pairs.
        assert!(strength("7c 7d Kh Kc 2d 2s 4h")? > strength("7c 7d Kh Kc 2d 2s 3h")?);
        assert_eq!(strength("Ac Ad 9h 7c 5d 3s 2h")?.category(), 1);
        assert_eq!(strength("Ac Jd 9h 7c 5d 3s 2h")?.category(), 0);
        assert_eq!(strength("As Kd Qh Jc 9s")?, strength("Ac Kh Qd Js 9c")?);
        Ok(())
    }

    /// Over all 2,598,960 five-card hands, `HandStrength` and `HandRank::numerize` must name the
    /// same 7,462 distinct hands, one to one, and put them in the same order.
    #[test]
    fn test_five_card_order_matches_hand_rank() {
        use std::collections::HashMap;
        let deck = Card::all();
        let mut by_strength: HashMap<HandStrength, (u8, u64)> = HashMap::new();
        let mut by_rank: HashMap<(u8, u64), HandStrength> = HashMap::new();
        for a in 0..52 {
            for b in a + 1..52 {
                for c in b + 1..52 {
                    for d in c + 1..52 {
                        for e in d + 1..52 {
                            let cards = [deck[a], deck[b], deck[c], deck[d], deck[e]];
                            let fast = HandStrength::evaluate(CardSet::from_cards(&cards));
                            let rank = HandRank::evaluate(cards).numerize();
                            assert_eq!(*by_strength.entry(fast).or_insert(rank), rank, "{cards:?}");
                            assert_eq!(*by_rank.entry(rank).or_insert(fast), fast, "{cards:?}");
                        }
                    }
                }
            }
        }
        assert_eq!(by_strength.len(), 7_462);
        let mut classes: Vec<_> = by_strength.into_iter().collect();
        classes.sort();
        for pair in classes.windows(2) {
            assert!(pair[0].1 < pair[1].1, "{pair:?} are out of order");
        }
    }

    /// With 6 or 7 cards, the result must be the best of the 5-card hands among them.
    #[test]
    fn test_six_and_seven_cards_take_the_best_five() {
        let mut rng = StdRng::seed_from_u64(20261229);
        let mut deck = Card::all();
        for round in 0..100_000 {
            deck.shuffle(&mut rng);
            let cards = &deck[..6 + round % 2];
            let set = CardSet::from_cards(cards);
            let best = (0u32..1 << cards.len())
                .filter(|chosen| chosen.count_ones() == 5)
                .map(|chosen| {
                    let five = cards
                        .iter()
                        .enumerate()
                        .filter(|(i, _)| chosen & (1 << i) != 0)
                        .fold(0, |bits, (_, card)| bits | card.bit());
                    HandStrength::evaluate(CardSet::from_bits(five))
                })
                .max();
            assert_eq!(Some(HandStrength::evaluate(set)), best, "{cards:?}");
        }
    }

    #[test]
    fn test_evaluate_cards_rejects_bad_input() -> Result<(), PokercraftLocalError> {
        assert!(strength("As Ah Ad Ac").is_err());
        assert!(strength("As Ks Qs Js 9s Ah Ad Ac").is_err());
        assert!(strength("As As Kd Qh Jc").is_err());
        assert_eq!(strength("As Kd Qh Jc 9s")?.category(), 0);
        Ok(())
    }

    #[test]
    #[should_panic(expected = "needs 5 to 7 cards")]
    fn test_evaluate_panics_on_four_cards() {
        let cards = ["As", "Ah", "Ad", "Ac"].map(|s| Card::try_from(s).unwrap());
        HandStrength::evaluate(CardSet::from_cards(&cards));
    }

    fn category_counts(n: usize) -> [u64; 9] {
        fn visit(start: usize, left: usize, set: CardSet, bits: &[u64], counts: &mut [u64; 9]) {
            if left == 0 {
                counts[HandStrength::evaluate(set).category() as usize] += 1;
                return;
            }
            for i in start..=(bits.len() - left) {
                let next = CardSet::from_bits(set.bits() | bits[i]);
                visit(i + 1, left - 1, next, bits, counts);
            }
        }
        let bits: Vec<u64> = Card::all().iter().map(Card::bit).collect();
        let mut counts = [0; 9];
        visit(0, n, CardSet::EMPTY, &bits, &mut counts);
        counts
    }

    #[test]
    fn test_five_card_category_counts() {
        assert_eq!(
            category_counts(5),
            [1_302_540, 1_098_240, 123_552, 54_912, 10_200, 5_108, 3_744, 624, 40]
        );
    }

    /// All 133,784,560 seven-card hands; about 2 seconds in release mode.
    /// Run with `cargo test --release -- --ignored`.
    #[test]
    #[ignore]
    fn test_seven_card_category_counts() {
        assert_eq!(
            category_counts(7),
            [
                23_294_460, 58_627_800, 31_433_400, 6_461_620, 6_180_020, 4_047_644, 3_473_184,
                224_848, 41_584
            ]
        );
    }
}
