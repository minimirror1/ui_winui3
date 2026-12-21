use acc_lan_web::{
    accounts::Accounts,
    dev::SimHost,
    server::{self, Identity, Options, Server},
    Role, SystemClock,
};
use std::{net::Ipv4Addr, path::PathBuf, sync::Arc};

#[tokio::main]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    let mut port = 48120;
    let mut bind = Ipv4Addr::LOCALHOST;
    let mut dir = PathBuf::from("/tmp/acc-lan-web-dev");
    let mut args = std::env::args().skip(1);
    while let Some(arg) = args.next() {
        match arg.as_str() {
            "--port" => port = args.next().ok_or("missing port")?.parse()?,
            "--bind" => bind = args.next().ok_or("missing address")?.parse()?,
            "--data-dir" => dir = args.next().ok_or("missing directory")?.into(),
            _ => return Err(format!("unknown argument: {arg}").into()),
        }
    }
    if port < 1024 || port == 48123 {
        return Err("use an unprivileged port other than 48123".into());
    }
    let clock = Arc::new(SystemClock);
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
        Options::default(),
        Identity {
            pc_number: 1,
            address: Some(bind),
        },
    )?;
    println!(
        "ACC2 simulated host: http://{bind}:{} (Ctrl-C to stop)",
        server.port
    );
    tokio::signal::ctrl_c().await?;
    server.shutdown().await;
    Ok(())
}
