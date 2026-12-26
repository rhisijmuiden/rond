/**
 * The header lines of a mail in a mailbox of Microsoft 365, as Graph gives them in `internetMessageHeaders`. Which lines
 * there are and their order come from real mails of 2022 to 2026; the values are made up.
 */
export interface Line {
  name: string;
  value: string;
}
export interface Post {
  from: string;
  name?: string;
  to?: string;
  subject?: string;
  at?: Date;
  messageId?: string;
}

const HOST = "AM0PR00MB0001.EURPRD00.PROD.OUTLOOK.COM";
const NEXT = "AM0PR00MB0002.EURPRD00.PROD.OUTLOOK.COM";
const EDGE = "AM0PEPF00000001.eurprd00.prod.outlook.com";
const TENANT = "11111111-2222-3333-4444-555555555555";
const ID = "00000000-1111-2222-3333-444444444444";

/** One line of text is one header line. Graph has put together what goes on on a next line. */
export const lines = (text: string): Line[] =>
  text
    .trim()
    .split("\n")
    .map((line) => ({ name: line.slice(0, line.indexOf(":")), value: line.slice(line.indexOf(":") + 1).trim() }));
const mailTime = (at: Date) => at.toUTCString().replace("GMT", "+0000");
const stampTime = (at: Date) => `${at.toUTCString().slice(5, 25)}.1756 (UTC)`;
const fill = (post: Post) => ({ name: "Jan Jansen", to: "support@example.com", subject: "Geen geluid", at: new Date("2026-12-26T09:00:00Z"), messageId: `<AM0PR00MB0001AAAA@${HOST}>`, ...post });
const domain = (address: string) => address.slice(address.lastIndexOf("@") + 1);

/** The same lines with another value for one of them. */
export const put = (list: Line[], name: string, value: string) => list.map((line) => (line.name.toLowerCase() === name.toLowerCase() ? { ...line, value } : line));

/** From a mailbox of the same organisation: out of Outlook, a phone, or a program that signs in as this colleague. `Return-Path` has no < and >. */
export function inside(post: Post): Line[] {
  const p = fill(post);
  return lines(`
Received: from ${NEXT} (2001:db8::2) by ${HOST} with HTTPS; ${mailTime(p.at)}
Received: from ${HOST} (2001:db8::1) by ${NEXT} (2001:db8::2) with Microsoft SMTP Server (version=TLS1_2, cipher=TLS_ECDHE_RSA_WITH_AES_256_GCM_SHA384) id 15.21.496.13; ${mailTime(p.at)}
Received: from ${HOST} ([fe80::1]) by ${HOST} ([fe80::1%7]) with mapi id 15.21.0496.013; ${mailTime(p.at)}
Authentication-Results: mx.microsoft.com 1; dkim=none (message not signed) header.d=none;dmarc=none action=none header.from=${domain(p.from)};
Content-Type: application/ms-tnef
Content-Transfer-Encoding: binary
From: "${p.name}" <${p.from}>
To: "Support" <${p.to}>
Subject: ${p.subject}
Thread-Topic: ${p.subject}
Thread-Index: AQHbAAAAAAAAAAAAAAAAAAAAAAAAAA==
Date: ${mailTime(p.at)}
Message-ID: ${p.messageId}
Accept-Language: nl-NL, en-US
Content-Language: nl-NL
X-MS-Exchange-Organization-SCL: 1
X-MS-TNEF-Correlator: ${p.messageId}
MIME-Version: 1.0
X-MS-Exchange-Organization-MessageDirectionality: Originating
X-MS-Exchange-Organization-AuthSource: ${HOST}
X-MS-Exchange-Organization-AuthAs: Internal
X-MS-Exchange-Organization-AuthMechanism: 04
X-MS-Exchange-Organization-Network-Message-Id: ${ID}
X-MS-PublicTrafficType: Email
X-MS-TrafficTypeDiagnostic: AM0PR00MB0001:EE_|AM0PR00MB0002:EE_|AM0PR00MB0001:EE_
Return-Path: ${p.from}
X-MS-Exchange-Organization-ExpirationStartTime: ${stampTime(p.at)}
X-MS-Exchange-Organization-ExpirationStartTimeReason: OriginalSubmit
X-MS-Exchange-Organization-ExpirationInterval: 1:00:00:00.0000000
X-MS-Exchange-Organization-ExpirationIntervalReason: OriginalSubmit
X-MS-Office365-Filtering-Correlation-Id: ${ID}
X-Microsoft-Antispam: BCL:0;ARA:13230040|366016;
X-Forefront-Antispam-Report: CIP:255.255.255.255;CTRY:;LANG:nl;SCL:1;SRV:;IPV:NLI;SFV:NSPM;H:${HOST};PTR:;CAT:NONE;SFS:(13230040)(366016);DIR:INT;
X-MS-Exchange-CrossTenant-OriginalArrivalTime: ${stampTime(p.at)}
X-MS-Exchange-CrossTenant-FromEntityHeader: Hosted
X-MS-Exchange-CrossTenant-Id: ${TENANT}
X-MS-Exchange-CrossTenant-AuthSource: ${HOST}
X-MS-Exchange-CrossTenant-AuthAs: Internal
X-MS-Exchange-CrossTenant-Network-Message-Id: ${ID}
X-MS-Exchange-CrossTenant-MailboxType: HOSTED
X-MS-Exchange-CrossTenant-UserPrincipalName: AAAA
X-MS-Exchange-Transport-CrossTenantHeadersStamped: AM0PR00MB0002
X-MS-Exchange-Transport-EndToEndLatency: 00:00:00.5527851
X-MS-Exchange-Processed-By-BccFoldering: 15.21.0472.005
X-Microsoft-Antispam-Mailbox-Delivery: ucf:0;jmr:0;auth:0;dest:I;ENG:(910001)(944506478);
X-Microsoft-Antispam-Message-Info: AAAA`);
}

/** What Exchange found out about a sender from outside. */
export interface Found {
  spf: string;
  mailfrom: string;
  dmarc: string;
  compauth: string;
}
export const stranger: Found = { spf: "pass", mailfrom: "example.net", dmarc: "dmarc=pass action=none", compauth: "compauth=pass reason=100" };
export const forged: Found = { spf: "fail", mailfrom: "example.com", dmarc: "dmarc=fail action=none", compauth: "compauth=fail reason=601" };

/**
 * From outside, in the name of whoever `post.from` says. `his`: lines that the sender wrote himself. Exchange takes its own
 * lines off mail from outside. `doorBroken`: it leaves them on. Nobody ever saw that, but then still nobody may get in.
 */
export function outside(post: Post, found = stranger, his = "", doorBroken = false): Line[] {
  const p = fill({ messageId: "<4vAC7cqj@mail.example.net>", ...post });
  const wrote = his ? lines(his) : [];
  return [
    ...lines(`
Received: from ${NEXT} (2001:db8::2) by ${HOST} with HTTPS; ${mailTime(p.at)}
Received: from AM0PR00CA0001.eurprd00.prod.exchangelabs.com (2001:db8::3) by ${NEXT} (2001:db8::2) with Microsoft SMTP Server (version=TLS1_2, cipher=TLS_ECDHE_RSA_WITH_AES_256_GCM_SHA384) id 15.21.496.13; ${mailTime(p.at)}
Received: from ${EDGE} (2001:db8::4) by AM0PR00CA0001.outlook.office365.com (2001:db8::3) with Microsoft SMTP Server (version=TLS1_3, cipher=TLS_AES_256_GCM_SHA384) id 15.21.472.19 via Frontend Transport; ${mailTime(p.at)}
Authentication-Results: mx.microsoft.com 1; spf=${found.spf} (sender IP is 192.0.2.66) smtp.mailfrom=${found.mailfrom}; dkim=none (message not signed) header.d=none;${found.dmarc} header.from=${domain(p.from)};${found.compauth}
Received-SPF: ${found.spf} (protection.outlook.com: domain of ${found.mailfrom}) receiver=protection.outlook.com; client-ip=192.0.2.66; helo=mail.example.net;
Received: from mail.example.net (192.0.2.66) by AM0PEPF00000001.mail.protection.outlook.com (198.51.100.1) with Microsoft SMTP Server (version=TLS1_3, cipher=TLS_AES_256_GCM_SHA384) id 15.21.472.14 via Frontend Transport; ${mailTime(p.at)}
X-IncomingTopHeaderMarker: OriginalChecksum:AAAA;UpperCasedChecksum:AAAA;SizeAsReceived:9804;Count:${8 + wrote.length}
Date: ${mailTime(p.at)}
Message-ID: ${p.messageId}
Subject: ${p.subject}
From: "${p.name}" <${p.from}>
To: ${p.to}
MIME-Version: 1.0
Content-Type: text/plain; charset="utf-8"`),
    ...wrote.filter(({ name }) => doorBroken || !/^x-ms-exchange-(organization|crosstenant)-/i.test(name)).map((line) => (/^authentication-results$/i.test(line.name) ? { ...line, name: "Authentication-Results-Original" } : line)),
    ...lines(`
Return-Path: bounce@${found.mailfrom}
X-IncomingHeaderCount: ${8 + wrote.length}
X-MS-Exchange-Organization-ExpirationStartTime: ${stampTime(p.at)}
X-MS-Exchange-Organization-ExpirationStartTimeReason: OriginalSubmit
X-MS-Exchange-Organization-ExpirationInterval: 1:00:00:00.0000000
X-MS-Exchange-Organization-ExpirationIntervalReason: OriginalSubmit
X-MS-Exchange-Organization-Network-Message-Id: ${ID}
X-EOPAttributedMessage: 0
X-EOPTenantAttributedMessage: ${TENANT}:0
X-MS-Exchange-Organization-MessageDirectionality: Incoming
X-MS-PublicTrafficType: Email
X-MS-Exchange-Organization-AuthSource: ${EDGE}
X-MS-Exchange-Organization-AuthAs: Anonymous
X-MS-Office365-Filtering-Correlation-Id: ${ID}
X-MS-Exchange-Organization-SCL: 1
X-Forefront-Antispam-Report: CIP:192.0.2.66;CTRY:NL;LANG:nl;SCL:1;SRV:;IPV:NLI;SFV:NSPM;H:mail.example.net;PTR:mail.example.net;CAT:NONE;SFS:(13230040)(366016);DIR:INB;
X-Microsoft-Antispam: BCL:0;ARA:13230040|366016;
X-MS-Exchange-CrossTenant-OriginalArrivalTime: ${stampTime(p.at)}
X-MS-Exchange-CrossTenant-Network-Message-Id: ${ID}
X-MS-Exchange-CrossTenant-Id: ${TENANT}
X-MS-Exchange-CrossTenant-AuthSource: ${EDGE}
X-MS-Exchange-CrossTenant-AuthAs: Anonymous
X-MS-Exchange-CrossTenant-FromEntityHeader: Internet
X-MS-Exchange-Transport-CrossTenantHeadersStamped: AM0PR00MB0002
X-MS-Exchange-Transport-EndToEndLatency: 00:00:02.0808475
X-MS-Exchange-Processed-By-BccFoldering: 15.21.0472.005
X-Microsoft-Antispam-Mailbox-Delivery: ucf:0;jmr:0;auth:0;dest:I;ENG:(910001)(944506478);
X-Microsoft-Antispam-Message-Info: AAAA`),
  ];
}

/** Every organisation has this same name for the sender of its own bounces, at its first address with Microsoft. */
export const EXCHANGE = "MicrosoftExchange329e71ec88ae4615bbc36ab6ce41109e@example.onmicrosoft.com";
/** Exchange itself: a mail did not arrive. The class of such a mail is REPORT.IPM.Note.NDR. */
export function bounce(post: Post): Line[] {
  const p = fill(post);
  return lines(`
Received: from ${NEXT} (2001:db8::2) by ${HOST} with HTTPS; ${mailTime(p.at)}
From: ${p.name} <${p.from}>
To: <${p.to}>
Date: ${mailTime(p.at)}
Content-Type: multipart/report; report-type=delivery-status; boundary="AAAA"
X-MS-Exchange-Organization-SCL: -1
X-MS-Exchange-Message-Is-Ndr:
Content-Language: nl-NL
Message-ID: ${p.messageId}
Subject: ${p.subject}
Auto-Submitted: auto-replied
X-MS-Exchange-Organization-AuthSource: ${NEXT}
X-MS-Exchange-Organization-AuthAs: Internal
X-MS-Exchange-Organization-AuthMechanism: 05
X-MS-Exchange-Organization-Network-Message-Id: ${ID}
X-Forefront-Antispam-Report: CIP:255.255.255.255;CTRY:;LANG:nl;SCL:-1;SRV:;IPV:NLI;SFV:SKI;H:;PTR:;CAT:NONE;SFS:;DIR:INB;
X-MS-Exchange-CrossTenant-FromEntityHeader: Hosted
X-MS-Exchange-CrossTenant-AuthSource: ${NEXT}
X-MS-Exchange-CrossTenant-AuthAs: Internal
X-MS-Exchange-Transport-CrossTenantHeadersStamped: AM0PR00MB0002
X-MS-Exchange-Organization-MessageDirectionality: Originating
MIME-Version: 1.0`);
}

/** Out of office, from a colleague. The class is IPM.Note.Rules.OofTemplate.Microsoft. */
export const holiday = (post: Post): Line[] => [
  ...put(put(put(inside(post), "Return-Path", "<>"), "X-MS-Exchange-Organization-AuthMechanism", "03"), "X-MS-Exchange-Organization-SCL", "-1"),
  ...lines(`
X-MS-Has-Attach:
X-Auto-Response-Suppress: All
X-MS-Exchange-Inbox-Rules-Loop: ${post.from}
x-ms-exchange-parent-message-id: <parent@example.com>
auto-submitted: auto-generated
x-ms-exchange-generated-message-source: Mailbox Rules Agent`),
];
