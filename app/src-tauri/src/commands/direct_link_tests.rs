//! The direct cable through the app: connect, the board check, discovery and what is remembered,
//! over a real PTY with a fake board on the other end. Also the recipe for driving direct mode from
//! a test: `serial::connect` with `link_kind: LinkKind::Direct` and the PTY's slave path as port.

// `#[cfg(test)]` on its own lines: the source-scanning guards leave out test code by that line.
#[cfg(test)]
#[cfg(unix)]
#[path = "../../crates/acc-xbee/tests/support/fake_board.rs"]
mod fake_board;

#[cfg(test)]
#[cfg(unix)]
mod tests {
    use std::io::{Read, Write};
    use std::sync::atomic::{AtomicBool, Ordering};
    use std::sync::Arc;
    use std::thread::JoinHandle;
    use std::time::Duration;

    use acc_core::LinkKind;
    use acc_xbee::port::DEFAULT_BAUD_RATE;
    use serialport::{SerialPort, TTYPort};
    use tauri::test::mock_app;
    use tauri::Manager;

    use super::fake_board::FakeBoard;
    use crate::commands::device::{discover_cabled_board, live_service, ping};
    use crate::commands::files::{device_get_file, device_verify_file};
    use crate::commands::serial::{connect, disconnect, SerialConnectRequest};
    use crate::polling::check_board;
    use crate::state::AppState;

    const BOARD_ID: u8 = 12;
    /// Longer than the board check counts an earlier reply as fresh.
    const STALE: Duration = Duration::from_millis(3_100);

    /// The far end of the cable. Dropping it pulls the cable out.
    struct Cable {
        path: String,
        powered: Arc<AtomicBool>,
        /// Set to reset the board before it takes the next bytes.
        reset: Arc<AtomicBool>,
        stop: Arc<AtomicBool>,
        thread: Option<JoinHandle<()>>,
    }

    impl Cable {
        fn new() -> Self {
            let (mut master, slave) = TTYPort::pair().expect("a pty pair");
            let path = slave.name().expect("the slave has a path");
            // `open` takes the slave exclusively, so the pair's handle has to go first.
            drop(slave);
            master.set_timeout(Duration::from_millis(5)).unwrap();
            let powered = Arc::new(AtomicBool::new(true));
            let reset = Arc::new(AtomicBool::new(false));
            let stop = Arc::new(AtomicBool::new(false));
            let thread = std::thread::spawn({
                let (powered, reset, stop) = (powered.clone(), reset.clone(), stop.clone());
                move || {
                    let mut board = FakeBoard::new(BOARD_ID);
                    let mut buf = [0u8; 256];
                    while !stop.load(Ordering::Relaxed) {
                        let Ok(count) = master.read(&mut buf) else {
                            std::thread::sleep(Duration::from_millis(1));
                            continue;
                        };
                        if reset.swap(false, Ordering::Relaxed) {
                            board = FakeBoard::new(BOARD_ID);
                        }
                        if powered.load(Ordering::Relaxed) {
                            let reply = board.feed(&buf[..count]);
                            let _ = master.write_all(&reply);
                        }
                    }
                }
            });
            Self {
                path,
                powered,
                reset,
                stop,
                thread: Some(thread),
            }
        }
    }

    impl Drop for Cable {
        fn drop(&mut self) {
            self.stop.store(true, Ordering::Relaxed);
            if let Some(thread) = self.thread.take() {
                thread.join().expect("the board thread");
            }
        }
    }

    fn request(port: &str, link_kind: LinkKind) -> SerialConnectRequest {
        SerialConnectRequest {
            port: port.to_owned(),
            baud_rate: DEFAULT_BAUD_RATE,
            virtual_mode: false,
            link_kind,
        }
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn a_direct_cable_tells_the_open_port_from_a_board_that_answers() {
        let dir = tempfile::tempdir().expect("a temp dir");
        let state = AppState::new(dir.path().to_path_buf());
        let cable = Cable::new();
        let mut misses = 0;
        assert!(
            check_board(&state, &mut misses).await.is_none(),
            "not connected"
        );

        let status = connect(&state, request(&cable.path, LinkKind::Direct))
            .await
            .expect("the pty opens");
        assert!(status.connected);
        assert_eq!(status.link_kind, Some(LinkKind::Direct));
        assert_eq!(status.board_responding, None, "not asked yet");

        let status = check_board(&state, &mut misses)
            .await
            .expect("a direct cable");
        assert_eq!(status.board_responding, Some(true));
        {
            let mut service = live_service(&state).await.unwrap();
            let board = discover_cabled_board(&mut service).await.unwrap();
            assert_eq!(
                board.expect("the board answers 0xFF").id,
                i32::from(BOARD_ID)
            );
        }

        // Board off: the port stays open. One miss is forgiven, two are not.
        cable.powered.store(false, Ordering::Relaxed);
        tokio::time::sleep(STALE).await;
        let status = check_board(&state, &mut misses).await.unwrap();
        assert_eq!(
            (status.connected, status.board_responding),
            (true, Some(true))
        );
        let status = check_board(&state, &mut misses).await.unwrap();
        assert_eq!(
            (status.connected, status.board_responding),
            (true, Some(false))
        );

        // Back on, it recovers on the same session.
        cable.powered.store(true, Ordering::Relaxed);
        let status = check_board(&state, &mut misses).await.unwrap();
        assert_eq!(status.board_responding, Some(true));

        let status = disconnect(&state).await.unwrap();
        assert_eq!(status.board_responding, None);
        assert!(check_board(&state, &mut misses).await.is_none());
    }

    /// Too quick for the board check to notice: nothing but the reset board's first reply says so.
    #[tokio::test(flavor = "multi_thread")]
    async fn a_board_reset_before_it_is_missed_answers_the_next_ping() {
        let dir = tempfile::tempdir().expect("a temp dir");
        let state = AppState::new(dir.path().to_path_buf());
        let cable = Cable::new();
        connect(&state, request(&cable.path, LinkKind::Direct))
            .await
            .expect("the pty opens");
        for _ in 0..4 {
            assert!(ping(&state, BOARD_ID.into()).await.unwrap().is_some());
        }

        cable.reset.store(true, Ordering::Relaxed);

        assert!(ping(&state, BOARD_ID.into()).await.unwrap().is_some());
        let status = check_board(&state, &mut 0).await.expect("a direct cable");
        assert_eq!(status.board_responding, Some(true));
        disconnect(&state).await.unwrap();
    }

    /// The board's `CMD_ERROR` is the answer: its own reason, not "No response from device.".
    #[tokio::test(flavor = "multi_thread")]
    async fn a_refused_file_command_shows_the_boards_reason() {
        let dir = tempfile::tempdir().expect("a temp dir");
        let state = AppState::new(dir.path().to_path_buf());
        let cable = Cable::new();
        connect(&state, request(&cable.path, LinkKind::Direct))
            .await
            .expect("the pty opens");
        let app = mock_app();
        app.manage(state);
        let path = "Setting/NOPE.TXT".to_owned();

        let read = device_get_file(app.state(), BOARD_ID.into(), path.clone(), 0)
            .await
            .unwrap();
        assert_eq!(read.error_detail, "File not found");
        assert!(read.is_save_blocked && read.save_token.is_none());

        let verified = device_verify_file(app.state(), BOARD_ID.into(), path, "x".to_owned())
            .await
            .unwrap();
        assert_eq!(verified.error_detail, "File not found");

        disconnect(&app.state::<AppState>()).await.unwrap();
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn pulling_the_cable_is_a_lost_link_and_the_kind_outlives_the_session() {
        let dir = tempfile::tempdir().expect("a temp dir");
        let state = AppState::new(dir.path().to_path_buf());
        let cable = Cable::new();
        let path = cable.path.clone();
        connect(&state, request(&path, LinkKind::Direct))
            .await
            .expect("the pty opens");

        drop(cable);
        assert!(check_board(&state, &mut 0).await.is_none());

        {
            let serial = state.serial.lock().unwrap();
            assert!(!serial.connected);
            // What the LAN web's 재연결 reopens the port as.
            assert_eq!(serial.link_kind, LinkKind::Direct);
        }
        // And what it, auto-connect and auto-reconnect start from after a restart.
        let restarted = AppState::new(dir.path().to_path_buf());
        assert_eq!(
            restarted.settings.lock().unwrap().last_link_kind,
            LinkKind::Direct
        );
        assert_eq!(restarted.serial.lock().unwrap().link_kind, LinkKind::Direct);
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn an_xbee_link_is_neither_checked_nor_asked_who_is_there() {
        let dir = tempfile::tempdir().expect("a temp dir");
        let state = AppState::new(dir.path().to_path_buf());
        state.serial.lock().unwrap().virtual_mode = true;
        let mut request = request("COM7", LinkKind::Xbee);
        request.virtual_mode = true;

        let status = connect(&state, request).await.unwrap();

        assert_eq!(status.link_kind, Some(LinkKind::Xbee));
        assert!(check_board(&state, &mut 0).await.is_none());
        let mut service = live_service(&state).await.unwrap();
        assert!(discover_cabled_board(&mut service).await.unwrap().is_none());
    }
}
