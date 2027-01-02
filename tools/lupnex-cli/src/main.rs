use lupnex_protocol::{Frame, FrameType, HEADER_LEN};
use std::{
    env,
    io::{self, Read, Write},
    net::{TcpListener, TcpStream},
    process,
};

fn main() {
    if let Err(error) = run() {
        eprintln!("erro: {error}");
        process::exit(1);
    }
}

fn run() -> Result<(), Box<dyn std::error::Error>> {
    let args: Vec<String> = env::args().collect();
    match args.get(1).map(String::as_str) {
        Some("listen") => listen(args.get(2).map(String::as_str).unwrap_or("127.0.0.1:7000")),
        Some("send") if args.len() >= 4 => send(&args[2], &args[3..].join(" ")),
        _ => {
            eprintln!(
                "Uso:\n  lupnex-cli listen [host:porta]\n  lupnex-cli send <host:porta> <mensagem>"
            );
            Ok(())
        }
    }
}

fn listen(address: &str) -> Result<(), Box<dyn std::error::Error>> {
    let listener = TcpListener::bind(address)?;
    println!(
        "LUPNEX TCP harness escutando em {address} (somente desenvolvimento; sem criptografia)"
    );
    for incoming in listener.incoming() {
        let mut stream = incoming?;
        match read_frame(&mut stream) {
            Ok(bytes) => match Frame::decode(&bytes) {
                Ok(frame) if frame.frame_type == FrameType::Text => {
                    println!(
                        "peer={} seq={} texto={}",
                        stream.peer_addr()?,
                        frame.sequence,
                        frame.text_body()?
                    );
                }
                Ok(frame) => println!("frame recebido: {:?}", frame.frame_type),
                Err(error) => eprintln!("frame inválido: {error}"),
            },
            Err(error) => eprintln!("falha lendo frame: {error}"),
        }
    }
    Ok(())
}

fn send(address: &str, message: &str) -> Result<(), Box<dyn std::error::Error>> {
    let frame = Frame::text(1, message)?;
    let bytes = frame.encode()?;
    let mut stream = TcpStream::connect(address)?;
    stream.write_all(&bytes)?;
    stream.flush()?;
    println!(
        "frame enviado para {address} ({} bytes; plaintext)",
        bytes.len()
    );
    Ok(())
}

fn read_frame(stream: &mut TcpStream) -> io::Result<Vec<u8>> {
    let mut header = [0_u8; HEADER_LEN];
    stream.read_exact(&mut header)?;
    let length = u16::from_le_bytes([header[6], header[7]]) as usize;
    let mut bytes = Vec::with_capacity(HEADER_LEN + length);
    bytes.extend_from_slice(&header);
    let mut payload = vec![0_u8; length];
    stream.read_exact(&mut payload)?;
    bytes.extend_from_slice(&payload);
    Ok(bytes)
}
