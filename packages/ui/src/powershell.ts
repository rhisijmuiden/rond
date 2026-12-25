/** In single quotes only the quote itself is special. PowerShell takes the curly ones for a quote too. */
const quoted = (text: string) => `'${text.replace(/['‘’‚‛]/g, "$&$&")}'`;

/** The filter is in double quotes, with the address in single quotes inside it. The first go for PowerShell, the second for Exchange. */
const only = (mailbox: string) => `-RecipientRestrictionFilter "PrimarySmtpAddress -eq '${mailbox.replace(/'/g, "''").replace(/[`$"“”„]/g, "`$&")}'"`;

/** A scope belongs to one app: another Rond in the same organisation has a mailbox of its own. */
const scope = (name: string, clientId: string) => quoted(`${name} ${clientId.slice(0, 8)}`);

/** Lets an app send from one mailbox in Microsoft 365, and shows whether it may. `name` is what it is called there. */
export const permissionCommands = (name: string, clientId: string, objectId: string, mailbox: string) =>
  [
    "Connect-ExchangeOnline",
    `New-ServicePrincipal -AppId ${quoted(clientId)} -ObjectId ${quoted(objectId)} -DisplayName ${quoted(name)}`,
    `New-ManagementScope -Name ${scope(name, clientId)} ${only(mailbox)}`,
    `New-ManagementRoleAssignment -App ${quoted(objectId)} -Role 'Application Mail.Send' -CustomResourceScope ${scope(name, clientId)}`,
    `Test-ServicePrincipalAuthorization -Identity ${quoted(objectId)} -Resource ${quoted(mailbox)}`,
  ].join("\n");

/** The same permission, from now on for this mailbox instead of the one before. */
export const otherMailboxCommand = (name: string, clientId: string, mailbox: string) => `Set-ManagementScope ${scope(name, clientId)} ${only(mailbox)}`;
