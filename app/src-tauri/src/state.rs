/// Shared app state, registered via `.manage()` in `lib.rs`.
///
/// Phase 5+ adds `settings`, `serial`, `backend`, `time`, `ops` fields here (see
/// docs/architecture.md §2.2) as the corresponding `acc-*` crates get wired in.
#[derive(Default)]
pub struct AppState {}
