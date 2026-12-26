import { Alert, Avatar, Card, Chip, LoadFailed, Loading, PageHeader, Pill, Switch, put, refreshLive, setLive, useErrorText, useInOrder, useLive, useSession, type Role } from "@rond/ui";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import type { Category, Colleague, Team } from "../contract";
import { useNameOf } from "../tickets/parts";

const TEAM = "/api/team";

/** Who someone is and how much is on their plate. */
function Head({ person }: { person: Colleague }) {
  const { t } = useTranslation();
  const { user } = useSession();
  const busy = person.assigned + person.helping > 0;
  const load = [t("team.open", { count: person.assigned }), person.helping > 0 && t("team.helping", { count: person.helping })].filter(Boolean).join(", ");
  return (
    <div className="flex items-center gap-3.5 self-start">
      <Avatar id={person.id} name={person.name} className="size-12 text-base" />
      <div className="min-w-0">
        <h2 className="text-lg leading-snug tracking-tight [overflow-wrap:anywhere]">
          {person.name}
          {person.id === user!.id && <span className="font-sans text-sm font-normal text-muted"> ({t("people.you")})</span>}
        </h2>
        <p className="text-small text-muted">{person.roles.map((r: Role) => t(`roles.${r}.name`)).join(", ")}</p>
        {busy ? (
          <Link to={`/tickets?who=${person.id}`} className="text-small font-semibold text-link underline-offset-3 hover:underline">
            {load}
          </Link>
        ) : (
          <p className="text-small text-muted">{t("team.nothing")}</p>
        )}
      </div>
    </div>
  );
}

/** My own card: what am I good at, and do I want mail about it. Every change is saved at once. */
function MyCard({ me, mailNew, mailEnabled, categories }: { me: Colleague; mailNew: boolean; mailEnabled: boolean; categories: Category[] }) {
  const { t } = useTranslation();
  const nameOf = useNameOf();
  const errorText = useErrorText();
  const inOrder = useInOrder();
  const [problem, setProblem] = useState<string | null>(null);
  /** What was changed here and is not saved yet. */
  const [shown, setShown] = useState<{ categoryIds?: number[]; mailNew?: boolean }>({});
  const mine = shown.categoryIds ?? me.categoryIds;
  const save = async (change: { categoryIds?: number[]; mailNew?: boolean }) => {
    setProblem(null);
    setShown((s) => ({ ...s, ...change }));
    try {
      // Every answer counts, also when another press followed: that one can still fail.
      const last = await inOrder(async () => setLive(TEAM, await put<Team>(`${TEAM}/me`, change)));
      if (last === null) return;
      void refreshLive("/api/categories");
    } catch (e) {
      setProblem(errorText(e));
      // It may have been saved while the answer got lost, so first see what the server has.
      if ((await inOrder(() => refreshLive(TEAM))) === null) return;
    }
    setShown({});
  };
  const noAddress = (
    <>
      {t("team.noAddress")}{" "}
      <Link to="/account" className="font-semibold text-link underline underline-offset-3">
        {t("account.title")}
      </Link>
    </>
  );
  return (
    <Card className="mb-5 grid gap-x-10 gap-y-6 p-5 md:p-[22px] lg:grid-cols-[minmax(0,1fr)_minmax(0,1.9fr)]">
      <Head person={me} />
      <div className="space-y-6">
        <fieldset>
          <legend className="font-semibold">{t("team.skills")}</legend>
          {me.reachable && <p className="mt-0.5 text-small text-muted">{t("team.skillsHint")}</p>}
          <div className="mt-2.5 flex flex-wrap gap-2">
            {categories.map((c) => (
              <Pill key={c.id} on={mine.includes(c.id)} onClick={() => void save({ categoryIds: mine.includes(c.id) ? mine.filter((id) => id !== c.id) : [...mine, c.id] })}>
                {nameOf(c.name)}
              </Pill>
            ))}
          </div>
        </fieldset>
        <Switch checked={me.reachable && (shown.mailNew ?? mailNew)} disabled={!me.reachable} onChange={(on) => void save({ mailNew: on })} label={t("team.mail")} description={me.reachable ? t(mailEnabled ? "team.mailHint" : "team.mailOff") : noAddress} />
        {problem && <Alert tone="bad">{problem}</Alert>}
      </div>
    </Card>
  );
}

function PersonCard({ person, categories }: { person: Colleague; categories: Category[] }) {
  const { t } = useTranslation();
  const nameOf = useNameOf();
  const skills = categories.filter((c) => person.categoryIds.includes(c.id));
  return (
    <Card className="flex h-full flex-col gap-4 p-5 md:p-[22px]">
      <Head person={person} />
      {skills.length > 0 ? (
        <ul className="flex flex-wrap gap-1.5">
          {skills.map((c) => (
            <li key={c.id}>
              <Chip className="[overflow-wrap:anywhere] whitespace-normal!">{nameOf(c.name)}</Chip>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-small text-muted">{t("team.noSkills")}</p>
      )}
      {!person.reachable && <p className="text-small text-muted">{t("people.emailHint")}</p>}
    </Card>
  );
}

/** Who is good at what, and who has their hands full. */
export function TeamPage() {
  const { t } = useTranslation();
  const { user } = useSession();
  const team = useLive<Team>(TEAM);
  const list = useLive<{ categories: Category[] }>("/api/categories");
  const categories = list.data?.categories;
  const me = team.data?.people.find((p) => p.id === user!.id);
  const others = team.data?.people.filter((p) => p.id !== user!.id);
  return (
    <>
      <PageHeader title={t("team.title")} description={t("team.intro")} />
      {!team.data || !others || !categories ? (
        team.error || list.error ? (
          <LoadFailed onRetry={() => Promise.all([team.refresh(), list.refresh()])} />
        ) : (
          <Loading />
        )
      ) : (
        <>
          {me && <MyCard me={me} mailNew={team.data.me.mailNew} mailEnabled={team.data.mailEnabled} categories={categories} />}
          <ul className="grid grid-cols-1 gap-5 md:grid-cols-[repeat(auto-fill,minmax(330px,1fr))]">
            {others.map((person) => (
              <li key={person.id}>
                <PersonCard person={person} categories={categories} />
              </li>
            ))}
          </ul>
          {others.length === 0 && <p className="text-muted">{t("team.alone")}</p>}
        </>
      )}
    </>
  );
}
