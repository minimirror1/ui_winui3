//! `DeviceCommandGate`: one command in flight per device id.

use std::sync::{Arc, Mutex};
use std::time::Duration;

use acc_xbee::DeviceCommandGate;
use tokio::sync::oneshot;
use tokio::time::sleep;

type Log = Arc<Mutex<Vec<&'static str>>>;

fn record(log: &Log, entry: &'static str) {
    log.lock().expect("log mutex").push(entry);
}

#[tokio::test]
async fn a_second_command_for_the_same_device_waits() {
    let gate = Arc::new(DeviceCommandGate::new());
    let log: Log = Arc::default();
    let (release, released) = oneshot::channel();

    let first = tokio::spawn({
        let (gate, log) = (Arc::clone(&gate), Arc::clone(&log));
        async move {
            gate.run_exclusive(7, async {
                record(&log, "first-enter");
                released.await.expect("release");
                record(&log, "first-exit");
            })
            .await;
        }
    });

    // Let the first command take the gate.
    while log.lock().expect("log mutex").is_empty() {
        sleep(Duration::from_millis(1)).await;
    }

    let second = tokio::spawn({
        let (gate, log) = (Arc::clone(&gate), Arc::clone(&log));
        async move {
            gate.run_exclusive(7, async { record(&log, "second-enter") })
                .await;
        }
    });

    sleep(Duration::from_millis(30)).await;
    assert_eq!(
        *log.lock().expect("log mutex"),
        ["first-enter"],
        "the second command must not start while the first holds the gate"
    );

    release.send(()).expect("first command still running");
    first.await.expect("first task");
    second.await.expect("second task");

    assert_eq!(
        *log.lock().expect("log mutex"),
        ["first-enter", "first-exit", "second-enter"]
    );
}

#[tokio::test]
async fn different_devices_do_not_block_each_other() {
    let gate = Arc::new(DeviceCommandGate::new());
    let log: Log = Arc::default();
    let (release, released) = oneshot::channel();

    let busy = tokio::spawn({
        let (gate, log) = (Arc::clone(&gate), Arc::clone(&log));
        async move {
            gate.run_exclusive(1, async {
                record(&log, "device1-enter");
                released.await.expect("release");
            })
            .await;
        }
    });

    while log.lock().expect("log mutex").is_empty() {
        sleep(Duration::from_millis(1)).await;
    }

    // Device 2 runs to completion while device 1 is still holding its own gate.
    gate.run_exclusive(2, async { record(&log, "device2-done") })
        .await;

    assert_eq!(
        *log.lock().expect("log mutex"),
        ["device1-enter", "device2-done"]
    );
    assert_eq!(gate.tracked_devices(), 2);

    release.send(()).expect("device 1 still running");
    busy.await.expect("device 1 task");
}

#[tokio::test]
async fn queued_commands_run_in_arrival_order() {
    let gate = Arc::new(DeviceCommandGate::new());
    let log: Log = Arc::default();
    let (release, released) = oneshot::channel();

    let holder = tokio::spawn({
        let (gate, log) = (Arc::clone(&gate), Arc::clone(&log));
        async move {
            gate.run_exclusive(3, async {
                record(&log, "holder");
                released.await.expect("release");
            })
            .await;
        }
    });

    while log.lock().expect("log mutex").is_empty() {
        sleep(Duration::from_millis(1)).await;
    }

    let mut waiters = Vec::new();
    for name in ["one", "two", "three"] {
        let (gate, log) = (Arc::clone(&gate), Arc::clone(&log));
        waiters.push(tokio::spawn(async move {
            gate.run_exclusive(3, async { record(&log, name) }).await;
        }));
        // Stagger so arrival order is unambiguous.
        sleep(Duration::from_millis(5)).await;
    }

    release.send(()).expect("holder still running");
    holder.await.expect("holder task");
    for waiter in waiters {
        waiter.await.expect("waiter task");
    }

    assert_eq!(
        *log.lock().expect("log mutex"),
        ["holder", "one", "two", "three"]
    );
}

#[tokio::test]
async fn the_gate_is_released_when_a_command_panics() {
    let gate = Arc::new(DeviceCommandGate::new());

    let panicked = tokio::spawn({
        let gate = Arc::clone(&gate);
        async move {
            gate.run_exclusive(5, async { panic!("command blew up") })
                .await;
        }
    })
    .await;
    assert!(panicked.is_err(), "the panic propagates to the caller");

    // The C# `finally` equivalent: the next command still gets in.
    let ran = gate.run_exclusive(5, async { true }).await;
    assert!(ran);
}
