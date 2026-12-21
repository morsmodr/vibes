import { Link, useRevalidator } from "react-router";

import type { Route } from "./+types/solar-system";
import { fetchSolarSystem } from "../api.server";
import { CenteredNote, Viewer } from "../solar-system/viewer";

export function meta({}: Route.MetaArgs) {
  return [
    { title: "Solar System · Milky Way" },
    {
      name: "description",
      content: "The Sun and its planets, anchored in the Milky Way.",
    },
  ];
}

export function loader({ request }: Route.LoaderArgs) {
  return fetchSolarSystem(request.signal);
}

export default function SolarSystem({ loaderData }: Route.ComponentProps) {
  const retry = useRevalidator();
  if (!loaderData.system) {
    return (
      <main className="fixed inset-0 bg-black text-gray-100">
        <CenteredNote>
          <span role="alert">{loaderData.error}</span>
          <span className="mt-4 flex justify-center gap-5 text-sky-200">
            <button type="button" disabled={retry.state !== "idle"} onClick={() => retry.revalidate()}
              className="underline disabled:opacity-60">
              {retry.state === "idle" ? "Retry" : "Loading catalogue…"}
            </button>
            <Link className="underline" to="/">API status</Link>
          </span>
        </CenteredNote>
      </main>
    );
  }
  return (
    <Viewer
      key={loaderData.system.fetchedAt}
      system={loaderData.system}
      breadcrumb={<><Link to="/" className="hover:text-gray-200">Milky Way</Link> · Phase 1 prototype</>}
    />
  );
}
