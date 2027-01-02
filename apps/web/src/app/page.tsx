import { ConfigError, databaseFile, loadConfig } from "@/lib/config/config";
import { openDatabase } from "@/lib/storage/db";
import { getConnectionOverview, listConnections } from "@/lib/app-data";
import type { Locale } from "@/lib/copy";
import { getCopy } from "@/lib/copy";
import AppShell from "@/components/AppShell";
import ConfigErrorView from "@/components/ConfigErrorView";

export const dynamic = "force-dynamic";

interface HomeProps {
  searchParams?: Promise<Record<string, string | string[] | undefined>>;
}

export default async function Home({ searchParams }: HomeProps) {
  const raw = (await searchParams) ?? {};
  const query: Record<string, string | undefined> = {};
  for (const [key, value] of Object.entries(raw)) {
    query[key] = Array.isArray(value) ? value[0] : value;
  }
  const requestedLang: Locale | undefined =
    query.lang === "id" || query.lang === "en" ? query.lang : undefined;

  let config;
  try {
    config = loadConfig(process.env);
  } catch (err) {
    if (err instanceof ConfigError) {
      return <ConfigErrorView issues={err.issues} locale={requestedLang ?? "id"} />;
    }
    throw err;
  }

  const locale: Locale = requestedLang ?? config.language;
  const db = openDatabase(databaseFile(process.env));
  try {
    const connections = listConnections(db, config);
    const selected =
      connections.find((connection) => connection.name === query.connection)?.name ??
      connections[0]?.name;
    if (!selected) {
      const copy = getCopy(locale);
      return <main className="p-6">{copy.nav.noConnection}</main>;
    }
    const overview = getConnectionOverview(db, config, selected);
    if (!overview) {
      const copy = getCopy(locale);
      return <main className="p-6">{copy.nav.noConnection}</main>;
    }
    return (
      <AppShell
        connections={connections}
        initialOverview={overview}
        initialQuery={{ ...query, connection: selected }}
        defaultLang={config.language}
        initialNow={Date.now()}
        demoNotice={process.env.HOUSEKEEPERS_DEMO === "1"}
      />
    );
  } finally {
    db.close();
  }
}
