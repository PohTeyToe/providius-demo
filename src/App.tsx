import { useEffect, useState } from "react";
import { REPO } from "./data";
import Start from "./Start";
import Scorecard from "./Scorecard";
import CaseView from "./CaseView";
import Boundary from "./Boundary";
import Method from "./Method";

export type Route = { page: string; parts: string[] };

function parse(): Route {
  const h = window.location.hash.replace(/^#\/?/, "");
  const [page = "", ...parts] = h.split("/").map(decodeURIComponent);
  return { page: page || "start", parts };
}

export function go(path: string) {
  window.location.hash = path;
}

const NAV = [
  ["start", "Start"],
  ["scorecard", "Scorecard"],
  ["case", "Cases"],
  ["boundary", "Boundary"],
  ["method", "Method"],
];

export default function App() {
  const [route, setRoute] = useState<Route>(parse());
  useEffect(() => {
    const on = () => {
      setRoute(parse());
      window.scrollTo(0, 0);
    };
    window.addEventListener("hashchange", on);
    return () => window.removeEventListener("hashchange", on);
  }, []);
  useEffect(() => {
    const titles: Record<string, string> = { start: "Bridge Eval", scorecard: "Scorecard", case: "Case", boundary: "Boundary tests", method: "Method" };
    document.title = `${titles[route.page] ?? "Bridge Eval"} | Bridge Eval`;
  }, [route.page]);

  return (
    <div className="shell">
      <header className="top">
        <a className="brand" href="#/">
          <span className="tally" aria-hidden="true" />
          Bridge Eval
        </a>
        <nav aria-label="Sections">
          {NAV.map(([id, label]) => (
            <a key={id} href={`#/${id === "start" ? "" : id}`} aria-current={route.page === id ? "page" : undefined}>
              {label}
            </a>
          ))}
        </nav>
      </header>
      <main id="main">
        {route.page === "start" && <Start />}
        {route.page === "scorecard" && <Scorecard />}
        {route.page === "case" && <CaseView parts={route.parts} />}
        {route.page === "boundary" && <Boundary />}
        {route.page === "method" && <Method />}
        {!["start", "scorecard", "case", "boundary", "method"].includes(route.page) && (
          <section className="page">
            <h1>Not found</h1>
            <p>
              No page called <code>{route.page}</code>. <a href="#/">Back to the start</a>.
            </p>
          </section>
        )}
      </main>
      <footer className="foot">
        <p>Built by Abdallah Safi as an independent project. Not affiliated with Providius. Synthetic data; recorded model runs.</p>
        <p>
          <a href={REPO}>Code on GitHub</a>
          <span aria-hidden="true"> · </span>
          <a href="https://github.com/PohTeyToe">github.com/PohTeyToe</a>
        </p>
      </footer>
    </div>
  );
}
