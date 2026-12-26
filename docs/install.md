# Installing Rond

About half an hour. You need:

- a Debian 13 machine or container
- a name for it, such as `rond.example.com`, and a reverse proxy with a certificate
- someone who may add an app registration in Microsoft Entra ID

## 1. Container

A small LXC container is enough: Debian 13, unprivileged, 1 core, 1 GB memory, 8 GB disk. On Proxmox, leave **nesting** on, because systemd in Debian 13 needs it. Give it a fixed address.

## 2. Install

As root in the container:

```sh
apt update && apt install -y curl
curl -fsSL https://raw.githubusercontent.com/rhisijmuiden/rond/main/packaging/install.sh -o install.sh
bash install.sh
```

Add `--channel test` for the newest test version. Without internet: download the package and run `bash install.sh --file rond_<version>_amd64.deb`.

Rond now runs on port 8080. The first administrator is `admin` and its password is in a file:

```sh
cat /var/lib/rond/conf/initial-password
```

Settings such as the port are in `/etc/rond/env`. After a change: `systemctl restart rond`. The log: `journalctl -u rond`.

## 3. Reverse proxy

Microsoft only sends people back to an `https` address, so put a proxy in front.

Caddy:

```
rond.example.com {
    reverse_proxy 10.0.0.10:8080
}
```

nginx:

```nginx
server {
    listen 443 ssl;
    http2 on;  # pictures do not hold up the rest (nginx older than 1.25.1: listen 443 ssl http2;)
    server_name rond.example.com;
    # ssl_certificate ...; ssl_certificate_key ...;
    client_max_body_size 10m;
    location / {
        proxy_pass http://10.0.0.10:8080;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_set_header X-Forwarded-For $remote_addr;
        proxy_read_timeout 1h;  # restoring a large backup takes longer than the usual minute
    }
}
```

Rond believes the forwarded headers of any proxy in a private network. It is better to name yours: put `ROND_TRUST_PROXY=10.0.0.2` (the address of the proxy) in `/etc/rond/env`, and let only the proxy reach port 8080. That port has no encryption, and any other machine that reaches it can pretend to be someone else in the log and the sign-in limit.

**Cloudflare in front of the proxy?** Then add the [address ranges of Cloudflare](https://www.cloudflare.com/ips/), separated by commas: `ROND_TRUST_PROXY=10.0.0.2,173.245.48.0/20,...`. Without them Rond sees the address of Cloudflare for every visitor, and then thirty wrong passwords from anybody block signing in with a password for all of them.

## 4. First sign-in

Open `https://rond.example.com`, sign in as `admin` and change the password. The file with the first password is then removed. Keep this account: it is the way in when Microsoft sign-in does not work.

**Lost the password of `admin`?** As root on the machine:

```sh
rond-admin reset-password
```

This shows a new password once, removes the old one and signs `admin` out everywhere. If somebody deleted `admin` or took its rights away, the account comes back as administrator. `rond-admin reset-password <username>` does the same for another account with a password, without changing its rights. Rond keeps running. After ten wrong attempts a user name is blocked for 15 minutes, also for the new password, and after thirty every name from that address; `systemctl restart rond` ends that.

## 5. App registration in Microsoft Entra

In the [Entra admin center](https://entra.microsoft.com), under **App registrations**, choose **New registration**:

1. Name: `Rond`.
2. Supported account types: **Accounts in this organizational directory only** (single tenant).
3. Redirect URI: type **Web**, address `https://rond.example.com/api/auth/sso/callback`.

Then in the new registration:

4. **Overview**: copy the *Application (client) ID* and the *Directory (tenant) ID*.
5. **Certificates & secrets**: make a new client secret and copy its *Value*. It is shown once. Put the end date in your calendar: after that day nobody can sign in with Microsoft, and mail through Microsoft 365 stops too.
6. **API permissions**: only the delegated Microsoft Graph permissions `openid`, `profile` and `email`. Remove the rest and choose **Grant admin consent**.
7. **Token configuration** (recommended): add the optional claim `acct` to the ID token. Rond then always recognises guests, who may not sign in.

In Rond, on the page for Microsoft sign-in, fill in both IDs, the secret, the address `https://rond.example.com` and your mail domain, for example `example.com`. Test the connection, turn it on and save.

Only sign-in names in your domains get in. Everybody who signs in for the first time is a customer, who can report things but not manage anything.

## 6. People

Add your team on the page **Who can do what**: use their Microsoft sign-in address and pick the roles. They do not have to have signed in before. Make at least one of them administrator, so you do not depend on the `admin` account.

## 7. Mail through Microsoft 365

Rond can send its mail from a mailbox in Microsoft 365, with the app registration of step 5. It needs no mail server and no password. A shared mailbox is fine. On the page **Mail** in Rond:

1. Choose **Microsoft 365** and fill in the main address of the mailbox. Save, but not when Rond already sends mail in another way: then leave that for step 4, or mail stops until Microsoft is ready.
2. Give the app permission for this one mailbox. The commands for that are on the page, with everything filled in. Run them in Windows PowerShell on your own computer and sign in as an Exchange administrator or a global administrator. At the end every line has to say `True` and `CustomRecipientScope`. `Organization` in that place means every mailbox.
3. Wait 30 minutes to 2 hours: that is how long Microsoft needs. An attempt to send in between can make it take longer.
4. Send a test mail. When it arrives, turn on sending and save.

Leave the API permissions of step 5 as they are. With the application permission `Mail.Send` you do not need PowerShell, but then the app may send mail as everyone in your organisation, also after the commands. The page tells you when that is so, and how to undo it.

What Rond sends is under *Sent Items* in the mailbox. When an address does not exist, the report about that comes into the mailbox too. When the client secret of step 5 ends, sending stops, and administrators see a warning on the start page. Rond keeps its mail for almost three days, and sends it as soon as you fill in a new secret.

Another mail server works as well: choose **Own mail server (SMTP)**.

## 8. Mail that comes in

People can also mail their report. Rond reads the mailbox that it sends from: the mail of a colleague becomes a ticket, and an answer lands in the ticket that it belongs to. What Rond is not sure about waits for an administrator, on the page **Mailbox**. Nobody outside your organisation gets a mail from Rond, whatever they send.

Good to know before you begin:

- Rond can read everything in this mailbox, also what was sent. Take one without private mail.
- Whoever has the client secret of step 5 can read it too, from anywhere, and that secret is in every backup. Did you lose a backup? Make a new secret, fill it in and delete the old one.
- Rond only looks in the Inbox, and changes nothing there. It does not see junk mail and what Microsoft holds in quarantine, so look there yourself now and then.
- Answer in Rond and not from the mailbox: what you send from there never gets into the ticket.
- A colleague who mails for the first time gets an account in Rond, as at a first sign-in.

**First look at the mailbox itself.** Rond reads mail and no settings, so somebody has to check these once, in Windows PowerShell as in step 7:

```powershell
Connect-ExchangeOnline
$box = "support@example.com"
(Get-Mailbox $box).EmailAddresses
Get-Mailbox $box | Format-List ForwardingAddress, ForwardingSmtpAddress
Get-MailboxAutoReplyConfiguration $box | Format-List AutoReplyState
Get-InboxRule -Mailbox $box | Format-List Name, Description
Get-InboundConnector | Format-List Name, TreatMessagesAsInternal
```

| What it shows | What is right |
|---|---|
| The addresses, each with `smtp:` in front | Do people mail to another address in this list? Fill that in on the page **Mailbox**, or mail to it waits for an administrator |
| `ForwardingAddress`, `ForwardingSmtpAddress` | Empty. Otherwise mail can go somewhere else without ever getting into the Inbox |
| `AutoReplyState` | `Disabled`. Rond already tells people that their report is in |
| Rules | None. Rond does not find a mail that a rule moves or deletes |
| `TreatMessagesAsInternal` | Nowhere `True`. Otherwise a mail from outside looks like one of a colleague |

**Then turn it on**, on the page **Mailbox**:

1. Run the commands on that page. They give the app permission to read and to send, for this one mailbox. What is right already stays as it is. At the end both lines have to say `True` and `CustomRecipientScope`.
2. Choose the category for new reports and turn reading on. Microsoft needs 30 minutes to 2 hours, and Rond begins by itself as soon as it may.
3. Mail something yourself, and answer the mail that you get back. Both are in Rond within two minutes.
4. Fill in on the page **Mail**, under **Warnings**, who gets a mail when Rond cannot read the mailbox any more, or when a mail waits.

Keep rules and automatic replies out of this mailbox from then on. *Ignore conversation* in Outlook also throws away every later answer.

**Do only colleagues mail this address?** Then let Microsoft refuse all others at the door. They hear that at once, and you have no spam to look at. A supplier, or a form on a website that sends from elsewhere, does not get in either. Let a colleague mail right after this, to see that it still works.

```powershell
Set-Mailbox -Identity "support@example.com" -RequireSenderAuthenticationEnabled $true
```

**When it does not work.** The page says what is wrong, and under **Does something go wrong?** are the usual causes. These are rare:

| What you see | What to do |
|---|---|
| `You must be assigned a delegating role assignment` | `Add-RoleGroupMember "Organization Management" -Member you@example.com`, wait a few minutes and sign in again |
| Microsoft keeps Rond out, also after two hours and after starting over | `Get-ApplicationAccessPolicy` shows whether an older rule for apps does that. Whoever made it decides whether it can go |
| The mail of every colleague waits as "May not be real" | Your mail goes through another service first, such as a filter or a program that adds signatures. Let mail between colleagues go around it |
| A file is missing now and then | *Dynamic Delivery* in Microsoft Defender delivers a file later than its mail. *Block* does not |

**To stop**, turn reading off on the page **Mailbox**. That works at once. After that you can take the permission to read away as well, with the ID of step 5. Sending goes on:

```powershell
Connect-ExchangeOnline
Get-ServicePrincipal | Where-Object AppId -eq "<Application (client) ID>" | ForEach-Object { Get-ManagementRoleAssignment -RoleAssignee $_.ObjectId } | Where-Object Role -eq "Application Mail.Read" | ForEach-Object { Remove-ManagementRoleAssignment $_.Name -Confirm:$false }
```

**A copy of the machine**, such as a clone to try something, reads the same mailbox. Everybody gets everything twice then. Give a copy no internet until reading is off there.

A shared mailbox without a licence holds 50 GB, and when it is full Rond cannot send any more either. Empty old mail once a year.

## 9. Backup to a NAS

On the NAS, make a shared folder just for this, for example `rond-backup`, and a user who may only write there. In Rond, on the backup page:

1. Add a location of type SMB: address of the NAS, share `rond-backup`, a folder if you want one, user and password. Turn on encryption if the NAS supports SMB3 encryption.
2. Test the connection and save.
3. Turn on the schedule. The default is a full backup on Sunday and the changes on the other nights, at 3:00. Times are in the zone Europe/Amsterdam; for another one, put for example `TZ=Europe/Brussels` in `/etc/rond/env` and restart.
4. Make a backup right away and check that it is in the list.
5. On the page **Mail**, fill in under **Warnings** who gets a mail when a backup fails. Administrators also see it on the start page.

A backup holds everything, including the key that protects stored passwords. Let only administrators read the shared folder.

**Restoring on a new machine:** install Rond, sign in as `admin` with the new first password, add the same location, choose the backup and restore it. Rond restarts, everybody has to sign in again, and from then on the accounts from the backup apply. `/etc/rond/env` is not in the backup.

After every restore Rond does not read the mailbox any more, because the old machine may still do that. Turn it on again on the page **Mailbox** when no other Rond reads it. Reports that came by mail since the backup come in once more then, with a new number.

A backup only goes back into the version that made it, or a newer one. If Rond says that a backup is newer, install that version first.

## 10. Updates

Rond checks for new versions by itself. An administrator installs them with one click; Rond is away for a few seconds.

- **Production**: finished versions.
- **Test**: every change, for trying things out. Do not use it for your real team.

By hand: run `install.sh` again. If an update from Rond fails, `journalctl -u 'rond-update-*'` tells why.

## Removing

`apt remove rond` keeps your data. `apt purge rond` deletes everything in `/var/lib/rond` and `/etc/rond`.
