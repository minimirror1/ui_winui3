use acc_lan_web::{
    accounts::Accounts,
    dev::SimHost,
    peers::Peer, server::{self, Identity, Options, Server},
    Clock, Role,
};
use std::{
    net::Ipv4Addr,
    path::PathBuf,
    sync::{atomic::{AtomicI64, Ordering}, Arc},
};

/// The system clock plus a forward offset. On Unix, `kill -USR1 <pid>` moves it 31 minutes ahead,
/// so a live check can watch a 30-minute admin session (or a lockout) run out on the server
/// without waiting. Test harness only; the app always uses the system clock.
#[derive(Default)]
struct JumpClock(AtomicI64);

impl Clock for JumpClock {
    fn now(&self) -> chrono::DateTime<chrono::Utc> {
        chrono::Utc::now() + chrono::Duration::seconds(self.0.load(Ordering::Relaxed))
    }
}

#[tokio::main]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    let mut port = 48120;
    let mut bind = Ipv4Addr::LOCALHOST;
    let mut dir = PathBuf::from("/tmp/acc-lan-web-dev");
    let mut args = std::env::args().skip(1);
    let mut peers = Vec::new();
    while let Some(arg) = args.next() {
        match arg.as_str() {
            "--port" => port = args.next().ok_or("missing port")?.parse()?,
            "--bind" => bind = args.next().ok_or("missing address")?.parse()?,
            "--data-dir" => dir = args.next().ok_or("missing directory")?.into(),
            // The PC tab's QR exactly as the app draws it, for the browser mock of that tab.
            "--print-qr" => {
                let url = args.next().ok_or("missing URL")?;
                println!("{}", acc_lan_web::service::Service::qr_svg(&url).ok_or("URL too long")?);
                return Ok(());
            }
            "--peer" => {
                let value = args.next().ok_or("missing peer")?;
                let mut parts = value.split(',');
                let pc = parts.next().ok_or("peer must be PC,IP,PORT")?.parse()?;
                let ip = parts.next().ok_or("peer must be PC,IP,PORT")?.parse()?;
                let peer_port = parts.next().ok_or("peer must be PC,IP,PORT")?.parse()?;
                if parts.next().is_some() { return Err("peer must be PC,IP,PORT".into()); }
                peers.push(Peer::new(pc, ip, peer_port, format!("simulated-{pc:02}")));
            }
            _ => return Err(format!("unknown argument: {arg}").into()),
        }
    }
    if port < 1024 || port == 48123 {
        return Err("use an unprivileged port other than 48123".into());
    }
    let clock = Arc::new(JumpClock::default());
    #[cfg(unix)]
    let jump = clock.clone();
    let accounts = Arc::new(Accounts::open(&dir, clock.clone()));
    for (role, key) in [
        (Role::Staff, "ACC_LAN_STAFF_PASSWORD"),
        (Role::Admin, "ACC_LAN_ADMIN_PASSWORD"),
    ] {
        if let Ok(secret) = std::env::var(key) {
            accounts.set_password(role, &secret)?;
        }
    }
    let server = Server::start(
        &tokio::runtime::Handle::current(),
        server::bind(&[bind], &[port])?,
        Arc::new(SimHost::default()),
        accounts,
        clock,
        Options { initial_peers: peers, ..Options::default() },
        Identity {
            pc_number: 1,
            address: Some(bind),
            instance_id: "00000000000000000000000000000001".into(),
        },
    )?;
    println!(
        "ACC2 simulated host: http://{bind}:{} (Ctrl-C to stop)",
        server.port
    );
    #[cfg(unix)]
    {
        let mut usr1 = tokio::signal::unix::signal(tokio::signal::unix::SignalKind::user_defined1())?;
        tokio::spawn(async move {
            while usr1.recv().await.is_some() {
                let ahead = jump.0.fetch_add(31 * 60, Ordering::Relaxed) + 31 * 60;
                println!("clock moved 31 minutes ahead (now +{} min)", ahead / 60);
            }
        });
    }
    tokio::signal::ctrl_c().await?;
    server.shutdown().await;
    Ok(())
}
