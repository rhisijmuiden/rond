import { createServer, type AddressInfo } from "node:net";

export interface SmtpMock {
  port: number;
  /** Complete messages with their headers, as they came in. */
  mails: { to: string[]; raw: string }[];
  /** While true, every message is refused with a temporary error. */
  refuse: boolean;
  close: () => Promise<void>;
}

/** A small mail server without encryption or accounts that keeps what it gets. */
export async function startSmtpMock(): Promise<SmtpMock> {
  const server = createServer((socket) => {
    let received = "";
    let to: string[] = [];
    let inMessage = false;
    const say = (line: string) => socket.write(`${line}\r\n`);
    const command = (line: string) => {
      const verb = line.slice(0, 4).toUpperCase();
      if (verb === "RCPT") to.push(/<(.*)>/.exec(line)![1]!);
      if (verb === "DATA") inMessage = true;
      say(verb === "DATA" ? "354 go ahead" : verb === "QUIT" ? "221 bye" : "250 ok");
      if (verb === "QUIT") socket.end();
    };
    say("220 mail.example.com");
    socket.on("error", () => undefined);
    socket.on("data", (chunk) => {
      received += chunk.toString("latin1");
      for (;;) {
        const stop = inMessage ? "\r\n.\r\n" : "\r\n";
        const end = received.indexOf(stop);
        if (end < 0) return;
        const part = received.slice(0, end);
        received = received.slice(end + stop.length);
        if (!inMessage) {
          command(part);
          continue;
        }
        if (!mock.refuse) mock.mails.push({ to, raw: part });
        say(mock.refuse ? "451 try again later" : "250 kept");
        [to, inMessage] = [[], false];
      }
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const mock: SmtpMock = {
    port: (server.address() as AddressInfo).port,
    mails: [],
    refuse: false,
    close: () => new Promise((resolve) => server.close(() => resolve())),
  };
  return mock;
}

/** Settings for `mail.saveConfig` that send to the mock. */
export const smtpMockConfig = (mock: SmtpMock) => ({ enabled: true, host: "127.0.0.1", port: mock.port, security: "none", auth: { method: "none" }, fromAddress: "rond@example.com" });
