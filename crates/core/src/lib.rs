//! Pokercraft Core Library
//!
//! This crate provides core poker analysis functionality that can be compiled
//! for multiple targets:
//! - Native Rust library
//! - WebAssembly module (via wasm-bindgen) with `wasm` feature

pub mod bankroll;
pub mod card;
pub mod equity;
pub mod errors;
pub mod evaluator;
pub mod utils;

// Re-export commonly used types
pub use card::{Card, CardNumber, CardShape, Hand, HandRank};
pub use errors::PokercraftLocalError;
pub use evaluator::{CardSet, HandStrength};
