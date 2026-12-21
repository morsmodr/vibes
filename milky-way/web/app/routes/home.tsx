import { Form, Link, useNavigation } from "react-router";

import type { Route } from "./+types/home";
import { fetchGaiaSample, fetchHealth } from "../api.server";

export function meta({}: Route.MetaArgs) {
  return [
    { title: "Milky Way" },
    {
      name: "description",
      content: "API status and on-demand Gaia archive sample check.",
    },
  ];
}

export async function loader(_args: Route.LoaderArgs) {
  // Health only — do not contact ESA / Gaia on initial page load.
  const health = await fetchHealth();
  return { health };
}

export async function action(_args: Route.ActionArgs) {
  const sample = await fetchGaiaSample();
  return { sample };
}

export default function Home({
  loaderData,
  actionData,
}: Route.ComponentProps) {
  const navigation = useNavigation();
  const checkingGaia =
    navigation.state !== "idle" && navigation.formMethod === "POST";
  const { health } = loaderData;
  const sample = actionData?.sample;

  return (
    <main className="mx-auto max-w-3xl px-4 py-12 text-gray-900 dark:text-gray-100">
      <header className="mb-10 space-y-2">
        <p className="text-sm uppercase tracking-[0.2em] text-gray-500 dark:text-gray-400">
          Connection check
        </p>
        <h1 className="text-3xl font-semibold tracking-tight">Milky Way</h1>
        <p className="text-gray-600 dark:text-gray-300">
          API health loads with the page. Gaia is queried only when you ask.
        </p>
        <p>
          <Link
            to="/solar-system"
            className="text-sm font-medium text-sky-700 underline underline-offset-4 hover:text-sky-900 dark:text-sky-300 dark:hover:text-sky-100"
          >
            {navigation.location?.pathname === "/solar-system"
              ? "Loading the Solar System catalogue…"
              : "Open the Solar System prototype →"}
          </Link>
        </p>
      </header>

      <section className="mb-8 space-y-3" aria-labelledby="api-status-heading">
        <h2 id="api-status-heading" className="text-lg font-medium">
          API status
        </h2>
        {health.ok ? (
          <p className="rounded-md border border-emerald-200 bg-emerald-50 px-4 py-3 text-emerald-900 dark:border-emerald-800 dark:bg-emerald-950 dark:text-emerald-100">
            Reachable — status <span className="font-mono">{health.status}</span>
          </p>
        ) : (
          <p className="rounded-md border border-rose-200 bg-rose-50 px-4 py-3 text-rose-900 dark:border-rose-900 dark:bg-rose-950 dark:text-rose-100">
            Health check failed — {health.error}
          </p>
        )}
      </section>

      <section className="space-y-4" aria-labelledby="gaia-heading">
        <div className="flex flex-wrap items-center gap-4">
          <h2 id="gaia-heading" className="text-lg font-medium">
            Gaia sample
          </h2>
          <Form method="post">
            <button
              type="submit"
              disabled={checkingGaia}
              className="rounded-md bg-gray-900 px-4 py-2 text-sm font-medium text-white disabled:cursor-not-allowed disabled:opacity-60 dark:bg-gray-100 dark:text-gray-900"
            >
              {checkingGaia ? "Checking…" : "Check Gaia"}
            </button>
          </Form>
        </div>

        {!sample && !checkingGaia ? (
          <p className="text-sm text-gray-500 dark:text-gray-400">
            No sample requested yet.
          </p>
        ) : null}

        {sample?.ok ? (
          <div className="space-y-3">
            <p className="rounded-md border border-emerald-200 bg-emerald-50 px-4 py-3 text-emerald-900 dark:border-emerald-800 dark:bg-emerald-950 dark:text-emerald-100">
              Release <span className="font-mono">{sample.release}</span>
              {" · "}
              table <span className="font-mono">{sample.table}</span>
              {" · "}
              {sample.stars.length} stars
            </p>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[28rem] border-collapse text-left text-sm">
                <thead>
                  <tr className="border-b border-gray-200 dark:border-gray-700">
                    <th className="py-2 pr-4 font-medium">source_id</th>
                    <th className="py-2 pr-4 font-medium">ra (°)</th>
                    <th className="py-2 font-medium">dec (°)</th>
                  </tr>
                </thead>
                <tbody>
                  {sample.stars.map((star) => (
                    <tr
                      key={star.source_id}
                      className="border-b border-gray-100 dark:border-gray-800"
                    >
                      <td className="py-2 pr-4 font-mono">{star.source_id}</td>
                      <td className="py-2 pr-4 font-mono">
                        {star.ra.toFixed(6)}
                      </td>
                      <td className="py-2 font-mono">{star.dec.toFixed(6)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        ) : null}

        {sample && !sample.ok ? (
          <p className="rounded-md border border-rose-200 bg-rose-50 px-4 py-3 text-rose-900 dark:border-rose-900 dark:bg-rose-950 dark:text-rose-100">
            <span className="font-medium">{sample.error}</span>
            {" — "}
            {sample.message}
          </p>
        ) : null}
      </section>
    </main>
  );
}
