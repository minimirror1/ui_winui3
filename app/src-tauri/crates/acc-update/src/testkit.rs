//! TEST-ONLY helpers shared by the unit tests and (via `#[path]`) the `tests/` integration test.
//!
//! No key material is committed anywhere in this crate: every test generates a fresh Ed25519
//! keypair in memory and signs with it in the minisign file format, so nothing here can be
//! mistaken for, or reused as, a production key. The module is `#[cfg(test)]`, so none of it is
//! compiled into the library.
//!
//! It deliberately has no `crate::` imports, because the integration test includes this file
//! directly.

#![allow(dead_code)]

use base64::engine::general_purpose::STANDARD;
use base64::Engine;
use ring::rand::{SecureRandom, SystemRandom};
use ring::signature::{Ed25519KeyPair, KeyPair};
use serde_json::{json, Value};

/// An ephemeral minisign keypair.
pub struct TestKey {
    pair: Ed25519KeyPair,
    key_id: [u8; 8],
}

impl TestKey {
    pub fn generate() -> Self {
        let rng = SystemRandom::new();
        let mut seed = [0u8; 32];
        rng.fill(&mut seed).unwrap();
        let mut key_id = [0u8; 8];
        rng.fill(&mut key_id).unwrap();
        Self {
            pair: Ed25519KeyPair::from_seed_unchecked(&seed).unwrap(),
            key_id,
        }
    }

    /// The id the way `minisign -G` prints it (bytes reversed, uppercase hex).
    pub fn key_id_display(&self) -> String {
        self.key_id
            .iter()
            .rev()
            .map(|b| format!("{b:02X}"))
            .collect()
    }

    /// Bare key line: base64 of `"Ed" | key_id | public key`.
    pub fn pubkey_line(&self) -> String {
        let mut bin = b"Ed".to_vec();
        bin.extend_from_slice(&self.key_id);
        bin.extend_from_slice(self.pair.public_key().as_ref());
        STANDARD.encode(bin)
    }

    /// The `.pub` file text.
    pub fn pubkey_file(&self) -> String {
        format!(
            "untrusted comment: minisign public key {}\n{}\n",
            self.key_id_display(),
            self.pubkey_line()
        )
    }

    /// What goes in `tauri.conf.json` `plugins.updater.pubkey`: base64 of the `.pub` file text.
    pub fn pubkey_tauri(&self) -> String {
        STANDARD.encode(self.pubkey_file())
    }

    /// A `.minisig` file, prehashed (`ED`) like every current minisign / `tauri signer sign`.
    pub fn sign(&self, data: &[u8], trusted_comment: &str) -> String {
        self.sign_with_algo(*b"ED", data, trusted_comment)
    }

    /// A legacy (`Ed`, not prehashed) signature.
    pub fn sign_legacy(&self, data: &[u8], trusted_comment: &str) -> String {
        self.sign_with_algo(*b"Ed", data, trusted_comment)
    }

    /// The Tauri manifest `signature` field: base64 of the `.sig` file text.
    pub fn tauri_signature(&self, data: &[u8], trusted_comment: &str) -> String {
        STANDARD.encode(self.sign(data, trusted_comment))
    }

    /// Any other algorithm tag signs the raw data; the verifier rejects the tag before using it.
    pub fn sign_with_algo(&self, algo: [u8; 2], data: &[u8], trusted_comment: &str) -> String {
        let message = if algo == *b"ED" {
            blake2b_512(data).to_vec()
        } else {
            data.to_vec()
        };
        let signature = self.pair.sign(&message);

        let mut global_input = signature.as_ref().to_vec();
        global_input.extend_from_slice(trusted_comment.as_bytes());
        let global = self.pair.sign(&global_input);

        let mut bin = algo.to_vec();
        bin.extend_from_slice(&self.key_id);
        bin.extend_from_slice(signature.as_ref());
        format!(
            "untrusted comment: signature from minisign secret key\n{}\ntrusted comment: {}\n{}\n",
            STANDARD.encode(bin),
            trusted_comment,
            STANDARD.encode(global.as_ref())
        )
    }
}

/// A minimal valid manifest for `version`, optionally with an `acc` block.
pub fn manifest_json(version: &str, acc: Option<Value>) -> Value {
    let mut value = json!({
        "version": version,
        "notes": "notes",
        "pub_date": "2026-11-20T02:00:00Z",
        "platforms": {
            "windows-x86_64": {
                "signature": "c2ln",
                "url": "https://updates.example.com/acc/stable/setup.exe"
            }
        }
    });
    if let Some(acc) = acc {
        value["acc"] = acc;
    }
    value
}

// --- BLAKE2b-512 (RFC 7693), unkeyed, single shot -------------------------------------------
// Needed because minisign signs the BLAKE2b-512 hash of the data. Checked below against the RFC's
// own test vector and, end to end, by `minisign-verify` accepting the signatures made with it.

const IV: [u64; 8] = [
    0x6a09e667f3bcc908,
    0xbb67ae8584caa73b,
    0x3c6ef372fe94f82b,
    0xa54ff53a5f1d36f1,
    0x510e527fade682d1,
    0x9b05688c2b3e6c1f,
    0x1f83d9abfb41bd6b,
    0x5be0cd19137e2179,
];

const SIGMA: [[usize; 16]; 10] = [
    [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15],
    [14, 10, 4, 8, 9, 15, 13, 6, 1, 12, 0, 2, 11, 7, 5, 3],
    [11, 8, 12, 0, 5, 2, 15, 13, 10, 14, 3, 6, 7, 1, 9, 4],
    [7, 9, 3, 1, 13, 12, 11, 14, 2, 6, 5, 10, 4, 0, 15, 8],
    [9, 0, 5, 7, 2, 4, 10, 15, 14, 1, 11, 12, 6, 8, 3, 13],
    [2, 12, 6, 10, 0, 11, 8, 3, 4, 13, 7, 5, 15, 14, 1, 9],
    [12, 5, 1, 15, 14, 13, 4, 10, 0, 7, 6, 3, 9, 2, 8, 11],
    [13, 11, 7, 14, 12, 1, 3, 9, 5, 0, 15, 4, 8, 6, 2, 10],
    [6, 15, 14, 9, 11, 3, 0, 8, 12, 2, 13, 7, 1, 4, 10, 5],
    [10, 2, 8, 4, 7, 6, 1, 5, 15, 11, 9, 14, 3, 12, 13, 0],
];

pub fn blake2b_512(data: &[u8]) -> [u8; 64] {
    let mut h = IV;
    // Parameter block: digest length 64, no key, fanout 1, depth 1.
    h[0] ^= 0x0101_0000 ^ 64;

    let blocks: Vec<&[u8]> = if data.is_empty() {
        vec![&[][..]]
    } else {
        data.chunks(128).collect()
    };
    let mut counter: u128 = 0;
    for (index, chunk) in blocks.iter().enumerate() {
        counter += chunk.len() as u128;
        let mut block = [0u8; 128];
        block[..chunk.len()].copy_from_slice(chunk);
        compress(&mut h, &block, counter, index == blocks.len() - 1);
    }

    let mut out = [0u8; 64];
    for (i, word) in h.iter().enumerate() {
        out[i * 8..(i + 1) * 8].copy_from_slice(&word.to_le_bytes());
    }
    out
}

fn compress(h: &mut [u64; 8], block: &[u8; 128], counter: u128, last: bool) {
    let mut m = [0u64; 16];
    for (i, word) in m.iter_mut().enumerate() {
        *word = u64::from_le_bytes(block[i * 8..(i + 1) * 8].try_into().unwrap());
    }
    let mut v = [0u64; 16];
    v[..8].copy_from_slice(h);
    v[8..].copy_from_slice(&IV);
    v[12] ^= counter as u64;
    v[13] ^= (counter >> 64) as u64;
    if last {
        v[14] = !v[14];
    }
    for round in 0..12 {
        let s = &SIGMA[round % 10];
        mix(&mut v, [0, 4, 8, 12], m[s[0]], m[s[1]]);
        mix(&mut v, [1, 5, 9, 13], m[s[2]], m[s[3]]);
        mix(&mut v, [2, 6, 10, 14], m[s[4]], m[s[5]]);
        mix(&mut v, [3, 7, 11, 15], m[s[6]], m[s[7]]);
        mix(&mut v, [0, 5, 10, 15], m[s[8]], m[s[9]]);
        mix(&mut v, [1, 6, 11, 12], m[s[10]], m[s[11]]);
        mix(&mut v, [2, 7, 8, 13], m[s[12]], m[s[13]]);
        mix(&mut v, [3, 4, 9, 14], m[s[14]], m[s[15]]);
    }
    for i in 0..8 {
        h[i] ^= v[i] ^ v[i + 8];
    }
}

fn mix(v: &mut [u64; 16], [a, b, c, d]: [usize; 4], x: u64, y: u64) {
    v[a] = v[a].wrapping_add(v[b]).wrapping_add(x);
    v[d] = (v[d] ^ v[a]).rotate_right(32);
    v[c] = v[c].wrapping_add(v[d]);
    v[b] = (v[b] ^ v[c]).rotate_right(24);
    v[a] = v[a].wrapping_add(v[b]).wrapping_add(y);
    v[d] = (v[d] ^ v[a]).rotate_right(16);
    v[c] = v[c].wrapping_add(v[d]);
    v[b] = (v[b] ^ v[c]).rotate_right(63);
}

#[cfg(test)]
mod tests {
    use super::*;

    fn hex(bytes: &[u8]) -> String {
        bytes.iter().map(|b| format!("{b:02x}")).collect()
    }

    #[test]
    fn blake2b_matches_the_rfc_7693_vector() {
        assert_eq!(
            hex(&blake2b_512(b"abc")),
            "ba80a53f981c4d0d6a2797b69f12f6e94c212f14685ac4b74b12bb6fdbffa2d1\
             7d87c5392aab792dc252d5de4533cc9518d38aa8dbf1925ab92386edd4009923"
        );
    }

    #[test]
    fn blake2b_handles_empty_and_multi_block_input() {
        assert_eq!(
            hex(&blake2b_512(b"")),
            "786a02f742015903c6c6fd852552d272912f4740e15847618a86e217f71f5419\
             d25e1031afee585313896444934eb04b903a685b1448b755d56f701afe9be2ce"
        );
        // The multi-block path is covered end to end: `minisign-verify` hashes with its own
        // BLAKE2b, so a >128-byte message only verifies if this one agrees on every block.
        let key = TestKey::generate();
        let data = vec![0xA5u8; 1000];
        let sig = key.sign(&data, "t");
        let public = minisign_verify::PublicKey::decode(&key.pubkey_file()).unwrap();
        let signature = minisign_verify::Signature::decode(&sig).unwrap();
        public.verify(&data, &signature, false).unwrap();
    }
}
