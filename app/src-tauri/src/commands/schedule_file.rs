//! GET_FILE on `Setting/MT_SC.TXT` — the one way this app learns which schedule a device has stored
//! (`acc_protocol::mt_sc`). Shared by the Operating Hours page's reads (`commands::ops`) and the
//! date-override worker (`commands::date_override::scheduler`). Reads only.

use acc_protocol::mt_sc::{
    evaluate_schedule_file_response, ScheduleFile, ScheduleReadError, MT_SC_PATH,
};
use acc_protocol::serializer::encode_get_file;
use acc_protocol::{BinaryCommand, HOST_ID};
use acc_xbee::{SerialError, SerialService, SystemClock};

use crate::commands::device::AnyLink;

/// One GET_FILE round trip. The listed file size is not known here, so truncation shows up as a
/// file without seven readable lines — a failed read either way.
///
/// The outer `Err` is the port's own failure, for the caller that holds the port to report
/// (`note_link_error`).
pub(crate) async fn read_schedule_file(
    service: &mut SerialService<AnyLink, SystemClock>,
    device_id: u8,
) -> Result<Result<ScheduleFile, ScheduleReadError>, SerialError> {
    let packet = encode_get_file(HOST_ID, device_id, MT_SC_PATH);
    let response = service
        .send_binary_query(device_id, BinaryCommand::GetFile, &packet)
        .await?;
    Ok(evaluate_schedule_file_response(response.as_deref(), 0))
}
