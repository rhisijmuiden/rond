import type { Person, Ticket, TicketSummary } from "../contract";

/** "Sanne Bakker" is "Sanne", "Jansen, Jan" is "Jan", and somebody without a name is the first part of the address. */
export function firstName(name: string): string {
  const first = (name.split(",")[1] || name).trim().split(/\s+/)[0]!;
  return first.split("@")[0] || name;
}

/** First names, with as much of the last name as it takes to tell people apart: "Jan V.", or else the whole name. */
export function shortNames(everyone: Person[]): Map<number, string> {
  const people = [...new Map(everyone.map((person) => [person.id, person])).values()];
  const forms = ({ name }: Person) => {
    const first = firstName(name);
    const last = name.split(",")[0]!.trim().split(/\s+/).at(-1)!;
    return [first, `${first} ${last[0]}.`, name];
  };
  return new Map(
    people.map((person) => {
      const others = people.filter((p) => p.id !== person.id).map(forms);
      return [person.id, forms(person).find((form, i) => others.every((o) => o[i] !== form)) ?? person.name];
    }),
  );
}

const known = (people: (Person | null | undefined)[]) => people.filter((p) => !!p);
/** Everyone in a list of tickets. */
export const peopleIn = (tickets: TicketSummary[]) => known(tickets.flatMap((ticket) => [ticket.reporter, ticket.assignee, ...ticket.helpers]));
/** Everyone in one ticket, also who only said or did something. */
export const everyoneIn = (ticket: Ticket) => [...peopleIn([ticket]), ...known(ticket.messages.flatMap((m) => [m.author, m.event?.person]))];
