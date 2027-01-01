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
  const copy = getCopy(locale);
  return (
    <main className="mx-auto max-w-2xl px-6 py-12">
      <h1 className="text-xl font-semibold">{copy.nav.configErrorTitle}</h1>
      <ul className="mt-4 list-disc space-y-1 pl-5 text-sm">
        {issues.map((issue, index) => (
          <li key={`${issue.key}:${issue.line}:${index}`}>
            {fill(copy.nav.configIssue, {
              key: issue.key,
              line: issue.line,
              message: issue.message,
            })}
          </li>
        ))}
      </ul>
    </main>
  );
}
