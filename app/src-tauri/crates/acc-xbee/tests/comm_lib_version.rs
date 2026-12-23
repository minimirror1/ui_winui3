//! `acc-link` and `acc-protocol` are one communication library with one version number, which
//! devices report in `CMD_GET_VERSION` (`docs/device-version.md` §2).

use acc_protocol::device_version::COMM_LIB_VERSION;

#[test]
fn acc_link_and_acc_protocol_carry_the_same_version() {
    assert_eq!(
        format!("{}.0", acc_link::CRATE_VERSION),
        COMM_LIB_VERSION.to_string(),
        "bump acc-link and acc-protocol together"
    );
}
