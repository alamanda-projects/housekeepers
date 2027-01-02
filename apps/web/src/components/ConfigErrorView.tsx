"use client";

import { useEffect, useState } from "react";
import type { ConfigIssue } from "@/lib/config/config";
import type { Locale } from "@/lib/copy";
import { getCopy } from "@/lib/copy";
import { fill } from "@/lib/format";

export default function ConfigErrorView({
  issues,
  locale,
}: {
  issues: ConfigIssue[];
  locale: Locale;
}) {
  const [currentLocale, setCurrentLocale] = useState<Locale>(locale);
  const copy = getCopy(currentLocale);

  useEffect(() => {
    document.documentElement.lang = currentLocale;
  }, [currentLocale]);

  const localizeIssue = (issue: ConfigIssue): string => {
    if (issue.code) {
      const template = copy.configErrors[issue.code];
      if (template) return fill(template, issue.params ?? {});
    }
    return issue.message;
  };

  const missing = issues.find((issue) => issue.code === "configMissing");
  const title = missing ? copy.setup.title : copy.nav.configErrorTitle;

  return (
    <main className="mx-auto max-w-2xl px-6 py-12">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-xl font-semibold">{title}</h1>
        <div
          className="flex items-center gap-1"
          role="group"
          aria-label={copy.nav.language}
        >
          <button
            type="button"
            aria-pressed={currentLocale === "id"}
            onClick={() => setCurrentLocale("id")}
            className={`border px-1 text-xs ${
              currentLocale === "id" ? "border-current font-semibold" : "border-[var(--border)]"
            }`}
          >
            {copy.nav.idButton}
          </button>
          <button
            type="button"
            aria-pressed={currentLocale === "en"}
            onClick={() => setCurrentLocale("en")}
            className={`border px-1 text-xs ${
              currentLocale === "en" ? "border-current font-semibold" : "border-[var(--border)]"
            }`}
          >
            {copy.nav.enButton}
          </button>
        </div>
      </div>
      {missing ? (
        <div className="mt-4 space-y-3 text-sm" data-config-missing>
          <p>
            {fill(copy.setup.body, {
              file: missing.params?.file ?? missing.key,
            })}
          </p>
          <p className="font-semibold">{copy.setup.yamlLabel}</p>
          <pre className="overflow-x-auto border border-[var(--border)] p-3">
            <code data-setup-yaml>{copy.setup.yaml}</code>
          </pre>
          <p className="font-semibold">{copy.setup.envLabel}</p>
          <pre className="overflow-x-auto border border-[var(--border)] p-3">
            <code data-setup-env>{copy.setup.env}</code>
          </pre>
          <p>
            {fill(copy.setup.footer, {
              file: missing.params?.file ?? missing.key,
            })}
          </p>
        </div>
      ) : (
        <ul className="mt-4 list-disc space-y-1 pl-5 text-sm">
          {issues.map((issue, index) => (
            <li key={`${issue.key}:${issue.line}:${index}`}>
              {fill(copy.nav.configIssue, {
                key: issue.key,
                line: issue.line,
                message: localizeIssue(issue),
              })}
            </li>
          ))}
        </ul>
      )}
    </main>
  );
}
