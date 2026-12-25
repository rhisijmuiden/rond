import { createServer, type AddressInfo } from "node:net";

export interface SmtpMock {
  port: number;
  /** Complete messages with their headers, as they came in. */
  mails: { to: string[]; raw: string }[];
  /** How often somebody connected. */
  connections: number;
  /** While true, every message is refused with a temporary error. */
  refuse: boolean;
  /** When set: access tokens (OAuth 2.0), and nobody gets in without one of these. */
  tokens: string[] | null;
  /** How it refuses another token: like Google, which first wants an empty line, or else at once like Microsoft. */
  likeGoogle: boolean;
  /** What it says to these recipients instead of "ok", such as "550 5.1.1 no such person". Empty: nothing, ever. */
  answers: Record<string, string>;
  /** Called for every message that it keeps, before it says so. */
  onMail: () => void;
  close: () => Promise<void>;
}

/** A small mail server without encryption that keeps what it gets. */
export async function startSmtpMock(): Promise<SmtpMock> {
  const server = createServer((socket) => {
    let received = "";
    let to: string[] = [];
    let inMessage = false;
    mock.connections++;
    const say = (line: string) => socket.write(`${line}\r\n`);
    const command = (line: string) => {
      const verb = line.slice(0, 4).toUpperCase();
      const recipient = verb === "RCPT" ? /<(.*)>/.exec(line)![1]! : "";
      const answer = mock.answers[recipient];
      if (answer !== undefined) return answer && say(answer);
      if (verb === "EHLO" && mock.tokens) return say("250-mail.example.com\r\n250 AUTH XOAUTH2");
      if (verb === "AUTH") {
        const token = /auth=Bearer (\S*?)\x01/.exec(Buffer.from(line.split(" ")[2]!, "base64").toString())![1]!;
        return say(mock.tokens!.includes(token) ? "235 welcome" : mock.likeGoogle ? "334 e30=" : "535 5.7.3 Authentication unsuccessful");
      }
      if (!line) return say("535 5.7.8 Not accepted");
      if (verb === "RCPT") to.push(recipient);
      if (verb === "RSET") to = [];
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
        if (!mock.refuse) {
          mock.mails.push({ to, raw: part });
          mock.onMail();
        }
        say(mock.refuse ? "451 try again later" : "250 kept");
        [to, inMessage] = [[], false];
      }
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const mock: SmtpMock = {
    port: (server.address() as AddressInfo).port,
    mails: [],
    connections: 0,
    refuse: false,
    tokens: null,
    likeGoogle: false,
    answers: {},
    onMail: () => undefined,
    close: () => new Promise((resolve) => server.close(() => resolve())),
  };
  return mock;
}

/** Settings for `mail.saveConfig` that send to the mock. */
export const smtpMockConfig = (mock: SmtpMock) => ({ enabled: true, host: "127.0.0.1", port: mock.port, security: "none", auth: { method: "none" }, fromAddress: "rond@example.com" });
