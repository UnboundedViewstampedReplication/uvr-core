#[cfg(rattle_enabled)]
fn main() {
    uvr::maelstrom_host::run();
}

#[cfg(not(rattle_enabled))]
fn main() {
    eprintln!("maelstrom-rattle-kv needs RATTLE_CORE_LIB at build time");
    std::process::exit(1);
}
