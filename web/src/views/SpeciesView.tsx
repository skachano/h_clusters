// View 2: one state — structure, isomers, spin states, fragmentation channels, properties.
import { useEffect, useMemo, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { fetchApi, useBonds, useModes, useOrbitals, useStateDetail, type BondsOut, type Conditions, type StateDetail } from "../api/client";
import { ConditionSliders, ConditionsBar, Segmented } from "../components/ConditionsBar";
import { MoleculeViewer } from "../components/MoleculeViewer";
import { RawFiles } from "../components/RawFiles";
import { WikiLink } from "../components/WikiLink";
import { DivergingBars } from "../components/charts/DivergingBars";
import { LevelDiagram } from "../components/charts/LevelDiagram";
import { useConditions } from "../lib/conditions";
import { fmt, pretty, signed, species } from "../lib/format";
import { useT, type Key } from "../i18n";
import { multName, shapeName, verdictLabel } from "../i18n/terms";
import { atomLabel, atomSummaries } from "../lib/atoms";
import { HALO_FULL, haloStyle, halos as haloList, type Highlight } from "../lib/halos";
import { defaultOrbitalIndex, evaluateOrbital, ORBITAL_COLOR } from "../lib/orbitals";
import { bondStyle, MIN_BOND_ORDER, parseXyz } from "../lib/geometry";
import type { WikiPage } from "../lib/wiki";
import { VERDICT_FILL, VERDICT_INK } from "../lib/scales";

type ChannelQ = "d_e" | "d_0" | "d_g";

export function SpeciesView() {
  const params = useParams();
  const campaign = params.campaign ?? "baseline";
  const [m, charge, mult] = [Number(params.m), Number(params.charge), Number(params.mult)];
  const { conditions, update, search } = useConditions();
  const t = useT();
  const detail = useStateDetail(campaign, m, charge, mult, conditions);
  const s = detail.data;
  const back = `/c/${campaign}${search ? `?${search}` : ""}`;

  return (
    <div className="stack">
      <div>
        <Link to={back}>{t("sp.back")}</Link>
        <div className="row" style={{ alignItems: "baseline", gap: 12, marginTop: 6 }}>
          <h1>{species(m, charge)} <span className="secondary" style={{ fontWeight: 400 }}>{multName(t, mult)}</span></h1>
          {s && (
            <span className="badge" style={{ background: VERDICT_FILL[s.verdict], color: VERDICT_INK[s.verdict], border: "1px solid var(--border)" }}>
              {verdictLabel(t, s.verdict)}
            </span>
          )}
        </div>
        {s && s.multiplicities.length > 1 && (
          <nav className="nav" aria-label={t("sp.spinStates")} style={{ marginTop: 8 }}>
            {s.multiplicities.map((x) => (
              <Link key={x.mult} className={x.mult === mult ? "active" : ""}
                to={`/c/${campaign}/s/${m}/${charge}/${x.mult}${search ? `?${search}` : ""}`}>
                2S+1 = {x.mult} · {verdictLabel(t, x.verdict)}
              </Link>
            ))}
          </nav>
        )}
      </div>
      <ConditionsBar conditions={conditions} update={update} />
      {detail.isError && <p className="error">{t("sp.error", { error: String(detail.error) })}</p>}
      {detail.isPending && <p className="loading">{t("common.loading")}</p>}
      {s && <Detail s={s} stale={detail.isPlaceholderData} conditions={conditions} update={update} />}
    </div>
  );
}

type Update = (changes: Record<string, string | number | null>) => void;

function Detail({ s, stale, conditions, update }: { s: StateDetail; stale: boolean; conditions: Conditions; update: Update }) {
  const [structureId, setStructureId] = useState<number | null>(s.structure_id ?? null);
  useEffect(() => setStructureId(s.structure_id ?? null), [s.structure_id]);
  const isomer = s.isomers.find((i) => i.structure_id === structureId) ?? s.isomers[0];
  const xyz = useQuery({
    queryKey: ["xyz", structureId],
    enabled: structureId != null && structureId !== s.structure_id,
    queryFn: async () => (await fetchApi(`/api/structures/${structureId}.xyz`)).text(),
  });
  const shownXyz = structureId === s.structure_id ? s.xyz : xyz.data;
  const modes = useModes(structureId);
  const [modeIndex, setModeIndex] = useState<number | null>(null);
  useEffect(() => setModeIndex(null), [structureId]);
  const mode = modeIndex != null && modes.data ? modes.data.modes[modeIndex] : null;
  const bonds = useBonds(structureId);
  const [bondView, setBondView] = useState<"order" | "distance">("order");
  const byOrder = bondView === "order" && bonds.data != null;
  const atoms = useMemo(() => (bonds.data ? atomSummaries(bonds.data) : null), [bonds.data]);
  const t = useT();
  const atomLabels = useMemo(() => atoms?.map((a) => atomLabel(a, t)) ?? null, [atoms, t]);
  const openShell = atoms?.some((a) => a.spin != null) ?? false;
  const orbitals = useOrbitals(structureId);
  const hasOrbitals = Boolean(orbitals.data && orbitals.data.orbitals.length > 0);
  type Overlay = Highlight | "orbital";
  const [overlay, setOverlay] = useState<Overlay>("none");
  const [orbitalIdx, setOrbitalIdx] = useState<number>(-1);
  const [orbitalDensity, setOrbitalDensity] = useState<number>(1);
  useEffect(() => {
    setOrbitalIdx(orbitals.data ? defaultOrbitalIndex(orbitals.data.orbitals) : -1);
  }, [structureId, orbitals.data]);
  const shownOverlay: Overlay =
    (overlay === "spin" && !openShell) || (overlay === "orbital" && !hasOrbitals) || ((overlay === "charge" || overlay === "spin") && !atoms)
      ? "none"
      : overlay;
  const halos = useMemo(
    () => (atoms && (shownOverlay === "charge" || shownOverlay === "spin") ? haloList(atoms, shownOverlay) : null),
    [atoms, shownOverlay],
  );
  const selectedOrbital =
    shownOverlay === "orbital" && orbitals.data && orbitalIdx >= 0 ? orbitals.data.orbitals[orbitalIdx] ?? null : null;
  const orbitalVolume = useMemo(
    () => (shownXyz && orbitals.data && selectedOrbital ? evaluateOrbital(shownXyz, orbitals.data.basis, selectedOrbital) : null),
    [shownXyz, orbitals.data, selectedOrbital],
  );

  if (!s.structure_id) return <NoStructure s={s} />;

  return (
    <div className={`stack ${stale ? "stale" : ""}`}>
      <div className="cols-2">
        <div className="card stack" style={{ gap: 10 }}>
          <div className="row" style={{ justifyContent: "space-between", alignItems: "baseline" }}>
            <h2>{t("sp.structure")}</h2>
            <span className="secondary">
              {t("sp.structureMeta", {
                pg: isomer?.point_group ?? "–", shape: shapeName(t, isomer?.shape), units: isomer?.composition ?? "–",
                level: isomer?.geometry_level === "L1M" ? "RI-MP2" : "ωB97X-D4",
              })}
            </span>
          </div>
          {shownXyz && (
            <MoleculeViewer xyz={shownXyz} mode={mode} bondOrders={byOrder ? bonds.data!.loewdin : null}
              atomLabels={atomLabels} halos={halos} orbital={orbitalVolume} orbitalDensity={orbitalDensity}
              label={t("sp.view3d", { name: pretty(s.label) })} />
          )}
          {bonds.data && (
            <div className="row" style={{ justifyContent: "space-between", alignItems: "end", flexWrap: "wrap", gap: 10 }}>
              <Segmented label={t("sp.bonds")} value={bondView} onChange={setBondView} options={[
                { value: "order", label: t("sp.byOrder"), title: t("sp.byOrderTitle") },
                { value: "distance", label: t("sp.byDistance"), title: t("sp.byDistanceTitle") },
              ]} />
              {byOrder && <BondLegend animating={mode != null} />}
            </div>
          )}
          {(atoms || hasOrbitals) && (
            <div className="row" style={{ justifyContent: "space-between", alignItems: "end", flexWrap: "wrap", gap: 10 }}>
              <Segmented<Overlay> label={t("sp.overlay")} value={shownOverlay} onChange={setOverlay} options={[
                { value: "none", label: t("common.none") },
                ...(atoms ? [{ value: "charge" as const, label: t("sp.charge"), title: t("sp.chargeTitle") }] : []),
                ...(atoms && openShell ? [{ value: "spin" as const, label: t("sp.spin"), title: t("sp.spinTitle") }] : []),
                ...(hasOrbitals ? [{ value: "orbital" as const, label: t("sp.orbital"), title: t("sp.orbitalTitle") }] : []),
              ]} />
              {(shownOverlay === "charge" || shownOverlay === "spin") && <HaloLegend kind={shownOverlay} animating={mode != null} />}
              {shownOverlay === "orbital" && <OrbitalLegend animating={mode != null} />}
            </div>
          )}
          {shownOverlay === "orbital" && orbitals.data && (
            <div className="row" style={{ alignItems: "end", flexWrap: "wrap", gap: 12 }}>
              <div className="control">
                <label htmlFor="orbital">{t("sp.orbitalSelect", { method: orbitals.data.method })}<WikiLink page="foundations/homo-and-lumo" /></label>
                <select id="orbital" value={orbitalIdx} onChange={(e) => setOrbitalIdx(Number(e.target.value))}>
                  {orbitals.data.unrestricted ? (
                    <>
                      <optgroup label={t("sp.spinAlpha")}>
                        {orbitals.data.orbitals.map((o, i) => o.spin === "alpha" && (
                          <option key={`a-${o.index}`} value={i}>{o.label} ({signed(o.energy_ev, 2, "eV")})</option>
                        ))}
                      </optgroup>
                      <optgroup label={t("sp.spinBeta")}>
                        {orbitals.data.orbitals.map((o, i) => o.spin === "beta" && (
                          <option key={`b-${o.index}`} value={i}>{o.label} ({signed(o.energy_ev, 2, "eV")})</option>
                        ))}
                      </optgroup>
                    </>
                  ) : (
                    orbitals.data.orbitals.map((o, i) => (
                      <option key={o.index} value={i}>{o.label} ({signed(o.energy_ev, 2, "eV")})</option>
                    ))
                  )}
                </select>
              </div>
              <div className="control">
                <label htmlFor="orbital-density">{t("sp.orbitalDensity")}</label>
                <input id="orbital-density" type="range" min={0.3} max={2.5} step={0.1}
                  value={orbitalDensity} onChange={(e) => setOrbitalDensity(Number(e.target.value))} />
              </div>
            </div>
          )}
          {modes.data && (
            <div className="control">
              <label htmlFor="mode">{t("sp.mode", { level: modes.data.level === "L1M" ? "RI-MP2" : "ωB97X-D4" })}<WikiLink page="techniques/frequencies" /></label>
              <select id="mode" value={modeIndex ?? ""} onChange={(e) => setModeIndex(e.target.value === "" ? null : Number(e.target.value))}>
                <option value="">{t("common.none")}</option>
                {modes.data.frequencies.map((f, i) => (
                  <option key={i} value={i}>{f < 0 ? t("sp.imaginary", { f: Math.abs(f).toFixed(0) }) : f.toFixed(0)}</option>
                ))}
              </select>
            </div>
          )}
        </div>
        <Properties s={s} />
      </div>

      {bonds.data && atoms && shownXyz && (
        <div className="cols-2">
          <AtomTable atoms={atoms} method={bonds.data.method} />
          <BondTable bonds={bonds.data} xyz={shownXyz} />
        </div>
      )}

      <div className="cols-2">
        <Units s={s} />
        <FragmentTree s={s} />
      </div>

      <div className="cols-2">
        <Channels s={s} conditions={conditions} update={update} />
        <div className="card stack" style={{ gap: 10 }}>
          <h2>{t("sp.isomersAndSpins")}</h2>
          <div className="row" style={{ gap: 24 }}>
            <div style={{ flex: "1 1 340px", minWidth: 0 }}>
              <h3>{t("sp.isomers")}<WikiLink page="techniques/structure-search" /></h3>
              {/* one line per cell: in a narrow column Japanese would break between every character */}
              <div className="table-wrap"><table style={{ whiteSpace: "nowrap" }}>
                <thead><tr><th className="num">ΔE (eV)</th><th>{t("th.groups")}</th><th>{t("th.pointGroup")}</th><th>{t("sp.geometry")}</th><th><span className="sr-only">{t("view.label")}</span></th></tr></thead>
                <tbody>
                  {distinctIsomers(s.isomers).map(({ isomer: i, count }) => {
                    const selected = i.structure_id === (isomer?.structure_id ?? null);
                    return (
                      <tr key={i.structure_id} aria-selected={selected} style={selected ? { background: "var(--surface-2)" } : undefined}>
                        <td className="num">{i.relative.toFixed(3)}</td>
                        <td>{i.composition}{count > 1 && <span className="muted"> ×{count}</span>}</td>
                        <td>{i.point_group}</td>
                        <td>{i.geometry_level === "L1M" ? "RI-MP2" : "ωB97X-D4"}</td>
                        <td>
                          {selected ? <span className="muted">{t("sp.shown")}</span> : (
                            <button type="button" className="link-button" onClick={() => setStructureId(i.structure_id)}>{t("sp.viewIsomer")}</button>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table></div>
              <p className="hint">{t("sp.isomerHint")}</p>
            </div>
            <div style={{ flex: "1 1 200px" }}>
              <h3>{t("sp.spins")} <span className="unit">(eV)</span><WikiLink page="foundations/spin-and-multiplicity" /></h3>
              {s.multiplicities.some((x) => x.spin_gap != null) ? (
                <LevelDiagram
                  ariaLabel={t("sp.spinsAria")}
                  unit="eV"
                  levels={s.multiplicities.filter((x) => x.spin_gap != null).map((x) => ({
                    key: String(x.mult), label: `2S+1 = ${x.mult}`, value: x.spin_gap as number, selected: x.mult === s.mult,
                  }))}
                />
              ) : <p className="muted">{t("sp.onlyThisSpin")}</p>}
              {s.multiplicities.filter((x) => x.spin_gap == null).map((x) => (
                <p className="hint" key={x.mult}>2S+1 = {x.mult}: {t("sp.noEnergy", { verdict: verdictLabel(t, x.verdict) })}</p>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

type Isomer = StateDetail["isomers"][number];

/** Identical structures reached along several paths (same level, units, symmetry, energy). */
function distinctIsomers(isomers: Isomer[]): { isomer: Isomer; count: number }[] {
  const groups = new Map<string, { isomer: Isomer; count: number }>();
  for (const i of isomers) {
    const key = `${i.geometry_level}|${i.composition}|${i.point_group}|${i.energy.toFixed(6)}`;
    const g = groups.get(key);
    if (g) g.count += 1;
    else groups.set(key, { isomer: i, count: 1 });
  }
  return [...groups.values()];
}

function Channels({ s, conditions, update }: { s: StateDetail; conditions: Conditions; update: Update }) {
  const [q, setQ] = useState<ChannelQ>("d_e");
  const t = useT();
  const bars = s.channels.map((c) => ({ key: c.split, label: c.split, sublabel: c.limit !== c.split ? c.limit : undefined, value: c[q] ?? null }));
  const weakest = [...bars].filter((b) => b.value != null).sort((a, b) => (a.value as number) - (b.value as number))[0];
  return (
    <div className="card stack" style={{ gap: 10 }}>
      <div className="row" style={{ justifyContent: "space-between", alignItems: "flex-end" }}>
        <div>
          <h2>{t("sp.channels")}<WikiLink page="techniques/fragmentation" /></h2>
          <p className="hint">{t("sp.channelsHint")}</p>
        </div>
        <div className="stack" style={{ gap: 10, alignItems: "flex-start" }}>
          <Segmented<ChannelQ> label={t("sp.energy")} value={q} onChange={setQ}
            options={[{ value: "d_e", label: "D_e" }, { value: "d_0", label: "D₀" }, { value: "d_g", label: "D_G" }]} />
          {q === "d_g" && (
            <div className="row" style={{ alignItems: "flex-end", gap: "12px 20px" }}>
              <ConditionSliders conditions={conditions} update={update} idPrefix="channels-" />
            </div>
          )}
        </div>
      </div>
      {bars.length ? <DivergingBars bars={bars} unit="eV" highlight={weakest?.key} /> : <p className="muted">{t("sp.noChannels")}</p>}
    </div>
  );
}

function Units({ s }: { s: StateDetail }) {
  const t = useT();
  const levels = [
    { units: s.core_units, title: t("sp.coreUnits"), hint: "sp.coreUnitsHint" as const },
    { units: s.ion_cluster_units, title: t("sp.clusterUnits"), hint: "sp.clusterUnitsHint" as const },
  ];
  return (
    <div className="card stack" style={{ gap: 10 }}>
      <div>
        <h2>{t("sp.units")}<WikiLink page="foundations/units-language-or-physics" /></h2>
        <p className="hint">{t("sp.unitsHint")}</p>
      </div>
      {levels.map(({ units: u, title, hint }) => u && (
        <div key={title} className="stack" style={{ gap: 4 }}>
          <h3>{title} <span className="unit">({t(hint, { x: String(u.threshold) })})</span></h3>
          <p className="lede" style={{ margin: 0 }}>{pretty(u.alternatives[0])}</p>
          {u.alternatives.length > 1 && <p className="hint">{t("sp.alternatives", { list: u.alternatives.map(pretty).join(" | ") })}</p>}
          {u.groups && u.groups.length > 1 && (
            <ul className="secondary" style={{ margin: 0, paddingLeft: 18 }}>
              {u.units.map((unit, i) => (
                <li key={i}>{pretty(unit)}: {t("sp.unitAtoms", { atoms: u.groups![i].map((a) => `H${a + 1}`).join(", ") })}</li>
              ))}
            </ul>
          )}
          {u.equivalent != null && u.equivalent > 1 && <p className="hint">{t("sp.delocalised", { n: String(u.equivalent) })}</p>}
          {u.groups && u.groups.length > 1 && u.by && (
            <p className="hint">{u.by === "bond order" ? t("sp.placedByOrder") : t("sp.placedByDistance")}</p>
          )}
        </div>
      ))}
    </div>
  );
}

type Fragmentation = NonNullable<StateDetail["fragmentation"]>;

function FragmentTree({ s }: { s: StateDetail }) {
  const t = useT();
  const tree = s.fragmentation ?? {};
  const root = Object.keys(tree)[0];
  return (
    <div className="card stack" style={{ gap: 10 }}>
      <div>
        <h2>{t("sp.tree")}<WikiLink page="techniques/fragmentation" /></h2>
        <p className="hint">{t("sp.treeHint")}</p>
      </div>
      {root ? <TreeNode label={root} tree={tree} open /> : <p className="muted">{t("sp.noChannels")}</p>}
    </div>
  );
}

const TREE_OPEN_EV = 1;

/** The channels of one state; cheap ones open into their fragments' channels. */
function TreeNode({ label, tree, open = false }: { label: string; tree: Fragmentation; open?: boolean }) {
  const t = useT();
  const channels = tree[label] ?? [];
  const cheap = channels.filter((c) => c.d_e < TREE_OPEN_EV);
  const rest = channels.filter((c) => c.d_e >= TREE_OPEN_EV);
  if (!channels.length) return null;
  const row = (c: Fragmentation[string][number], leaf = false) => (
    <span className={`row${leaf ? " leaf-row" : ""}`} style={{ gap: 8, justifyContent: "space-between" }}>
      <span>{pretty(c.split)}</span>
      <span className="num secondary">{signed(c.d_e, 3, "eV")}</span>
    </span>
  );
  return (
    <ul className="tree" style={{ listStyle: "none", margin: 0, paddingLeft: open ? 0 : 16 }}>
      {cheap.map((c) => (
        <li key={c.split}>
          {c.electron ? row(c, true) : (
            <details open={open && c === cheap[0]}>
              <summary>{row(c)}</summary>
              <div style={{ paddingLeft: 12, borderLeft: "1px solid var(--border)" }}>
                {c.parts.map((p) => (
                  <div key={p}>
                    <span className="secondary">{pretty(p)}{!tree[p]?.length && <span className="muted"> · {t("sp.treeLeaf")}</span>}</span>
                    <TreeNode label={p} tree={tree} />
                  </div>
                ))}
              </div>
            </details>
          )}
        </li>
      ))}
      {rest.length > 0 && (
        <li>
          <details>
            <summary className="secondary">{t(rest.length === 1 ? "sp.treeMore.one" : "sp.treeMore.other", { n: String(rest.length) })}</summary>
            <ul style={{ listStyle: "none", margin: 0, paddingLeft: 16 }}>
              {rest.map((c) => <li key={c.split}>{row(c, true)}</li>)}
            </ul>
          </details>
        </li>
      )}
    </ul>
  );
}

function Properties({ s }: { s: StateDetail }) {
  const t = useT();
  // Label, value, and the wiki page that explains the label.
  const rows: [string, string, WikiPage?][] = [
    [t("sp.pDe"), `${signed(s.d_e, 3, "eV")}${s.channel ? ` → ${pretty(s.channel)}` : ""}`, "techniques/fragmentation"],
    [t("sp.pD0"), signed(s.d_0, 3, "eV"), "techniques/zero-point-energy"],
    [t("sp.pDh", { T: s.temperature.toFixed(0) }), signed(s.d_h, 3, "eV"), "techniques/thermochemistry"],
    [t("sp.pDg", { T: s.temperature.toFixed(0), p: s.pressure.toPrecision(3) }), `${signed(s.d_g, 3, "eV")}${s.channel_g && s.channel_g !== s.channel ? ` → ${pretty(s.channel_g)}` : ""}`, "techniques/thermochemistry"],
    ...(s.charge === -1 ? [[t("sp.pDetach"), signed(s.detachment, 3, "eV"), "techniques/ionization-and-electron-affinity"] as [string, string, WikiPage]] : []),
    ...(s.charge === 0 ? [[t("sp.pIonize"), signed(s.ionization, 3, "eV"), "techniques/ionization-and-electron-affinity"] as [string, string, WikiPage]] : []),
    ["HOMO / LUMO (HF)", `${fmt(s.homo, 2)} / ${fmt(s.lumo, 2)} eV`, "foundations/homo-and-lumo"],
    ["⟨S²⟩", s.s2 == null ? "–" : `${s.s2.toFixed(3)}${s.spin_contaminated ? t("sp.pContaminated") : ""}`, "pitfalls/spin-contamination"],
    [t("sp.pShape"), `${s.point_group ?? "–"} · ${shapeName(t, s.shape)}`, "techniques/point-groups"],
    [t("sp.pRg"), fmt(s.radius_of_gyration, 2, "Å")],
    [t("sp.pEnergy"), fmt(s.energy, 6, "Eh"), "methods/coupled-cluster"],
    [t("sp.pZpe"), fmt(s.zpe == null ? null : s.zpe * 27.211386, 3, "eV"), "techniques/zero-point-energy"],
  ];
  const ref = s.isomers[0];
  return (
    <div className="card stack" style={{ gap: 10 }}>
      <h2>{t("sp.properties")}</h2>
      <table>
        <tbody>
          {rows.map(([k, v, page]) => (
            <tr key={k}><th scope="row" style={{ fontWeight: 400 }}>{page ? <WikiLink page={page}>{k}</WikiLink> : k}</th><td className="num" style={{ textAlign: "right" }}>{v}</td></tr>
          ))}
        </tbody>
      </table>
      {ref && (
        <p className="hint">
          {t("sp.raw")}<RawFiles jobId={ref.ref_job_id} names={["job.inp", "job.out"]} record />
        </p>
      )}
    </div>
  );
}

function NoStructure({ s }: { s: StateDetail }) {
  const t = useT();
  const key = `sp.why.${s.verdict}`;
  const why = t((key in WHY ? key : "sp.why.other") as Key);
  return (
    <div className="card">
      <h2>{t("sp.noStructure")}</h2>
      <p className="lede">{why}{WHY_WIKI[s.verdict] && <WikiLink page={WHY_WIKI[s.verdict]} />}</p>
    </div>
  );
}

// Where the wiki explains why a state has no structure.
const WHY_WIKI: Record<string, WikiPage> = {
  unbound_electron: "pitfalls/unbound-anions",
  not_a_minimum: "techniques/frequencies",
  dissociates: "techniques/structure-search",
};

const WHY = Object.fromEntries(
  ["unbound_electron", "not_a_minimum", "dissociates", "atom"].map((v) => [`sp.why.${v}`, true]),
);


function BondLegend({ animating }: { animating: boolean }) {
  const t = useT();
  if (animating) return <span className="secondary">{t("sp.bondPause")}</span>;
  const samples = [0.25, 0.5, 0.75, 1];
  return (
    <figure className="row" style={{ gap: 8, alignItems: "center", margin: 0 }} aria-label={t("sp.bondLegendAria")}>
      <figcaption className="secondary">{t("sp.bondLegend")}</figcaption>
      {samples.map((o) => {
        const st = bondStyle(o)!;
        return (
          <span key={o} className="row" style={{ gap: 4, alignItems: "center" }}>
            <svg width="28" height="12" aria-hidden="true">
              <line x1="2" y1="6" x2="26" y2="6" stroke="var(--text-primary)" strokeOpacity={st.opacity}
                strokeWidth={st.radius * 2 * 40} strokeLinecap="round" />
            </svg>
            <span className="secondary">{o}</span>
          </span>
        );
      })}
      <span className="secondary">{t("sp.notDrawn", { x: MIN_BOND_ORDER })}</span>
    </figure>
  );
}

function BondTable({ bonds, xyz }: { bonds: BondsOut; xyz: string }) {
  const t = useT();
  const atoms = parseXyz(xyz);
  const mayer = new Map(bonds.mayer.map((b) => [`${b.i}-${b.j}`, b.order]));
  const rows = [...bonds.loewdin]
    .filter((b) => b.order >= MIN_BOND_ORDER || Math.abs(mayer.get(`${b.i}-${b.j}`) ?? 0) >= MIN_BOND_ORDER)
    .sort((a, b) => b.order - a.order);
  const distance = (i: number, j: number) =>
    Math.hypot(atoms[i].x - atoms[j].x, atoms[i].y - atoms[j].y, atoms[i].z - atoms[j].z);
  return (
    <details className="card">
      <summary>
        <h2 style={{ display: "inline" }}>{t("sp.bondOrders")}</h2><WikiLink page="foundations/electrons-charges-and-bond-lengths" />{" "}
        <span className="secondary">
          ({t(rows.length === 1 ? "sp.contacts.one" : "sp.contacts.other", { n: rows.length, x: MIN_BOND_ORDER, method: bonds.method })})
        </span>
      </summary>
      <p className="secondary">{t("sp.bondsAbout")}</p>
      <table>
        <thead><tr><th>{t("sp.atoms")}</th><th className="num">{t("sp.distance")}</th><th className="num">Löwdin</th><th className="num">Mayer</th></tr></thead>
        <tbody>
          {rows.map((b) => (
            <tr key={`${b.i}-${b.j}`}>
              <td>H{b.i + 1}–H{b.j + 1}</td>
              <td className="num">{distance(b.i, b.j).toFixed(3)}</td>
              <td className="num">{b.order.toFixed(3)}</td>
              <td className="num">{mayer.has(`${b.i}-${b.j}`) ? mayer.get(`${b.i}-${b.j}`)!.toFixed(3) : "–"}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </details>
  );
}


function AtomTable({ atoms, method }: { atoms: ReturnType<typeof atomSummaries>; method: string }) {
  const t = useT();
  const open = atoms.some((a) => a.spin != null);
  return (
    <details className="card">
      <summary><h2 style={{ display: "inline" }}>{t("sp.atoms")}</h2><WikiLink page="foundations/electrons-charges-and-bond-lengths" /> <span className="secondary">({atoms.length}, {method})</span></summary>
      <p className="secondary">{t(open ? "sp.atomsAbout.open" : "sp.atomsAbout.closed")}</p>
      <table>
        <thead>
          <tr>
            <th>{t("sp.atom")}</th><th className="num">{t("sp.chargeCol")}</th>{open && <th className="num">{t("sp.spinCol")}</th>}
            <th className="num">{t("sp.bondSum")}</th><th className="num">{t("sp.freeValence")}</th>
          </tr>
        </thead>
        <tbody>
          {atoms.map((a) => (
            <tr key={a.name}>
              <td>{a.name}</td>
              <td className="num">{signed(a.charge, 3)}</td>
              {open && <td className="num">{a.spin == null ? "–" : signed(a.spin, 3)}</td>}
              <td className="num">{a.bondSum.toFixed(3)}</td>
              <td className="num">{a.freeValence == null ? "–" : a.freeValence.toFixed(3)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </details>
  );
}


function HaloLegend({ kind, animating }: { kind: Exclude<Highlight, "none">; animating: boolean }) {
  const t = useT();
  if (animating) return <span className="secondary">{t("sp.haloPause")}</span>;
  const full = HALO_FULL[kind];
  const samples = [-full, -full / 2, full / 2, full];
  const name = kind === "charge" ? t("sp.haloCharge") : t("sp.haloSpin");
  return (
    <figure className="row" style={{ gap: 8, alignItems: "center", margin: 0 }} aria-label={t("sp.haloLegendAria", { name })}>
      <figcaption className="secondary">{name}</figcaption>
      {samples.map((v) => {
        const st = haloStyle(v, kind)!;
        return (
          <span key={v} className="row" style={{ gap: 3, alignItems: "center" }}>
            <svg width="18" height="18" aria-hidden="true">
              <circle cx="9" cy="9" r={st.radius * 12} fill={`var(${st.color})`} fillOpacity={st.opacity} />
              <circle cx="9" cy="9" r="3" fill="var(--text-muted)" />
            </svg>
            <span className="secondary">{signed(v, 2)}</span>
          </span>
        );
      })}
      <span className="secondary">
        {t("sp.haloScale", { kind: kind === "charge" ? t("sp.charge") : t("sp.spin"), x: (0.02 * full).toFixed(2) })}
      </span>
    </figure>
  );
}

function OrbitalLegend({ animating }: { animating: boolean }) {
  const t = useT();
  if (animating) return <span className="secondary">{t("sp.orbitalPause")}</span>;
  return (
    <figure className="row" style={{ gap: 8, alignItems: "center", margin: 0 }} aria-label={t("sp.orbitalLegendAria")}>
      <figcaption className="secondary">{t("sp.orbitalPhase")}</figcaption>
      {([["negative", "−"], ["positive", "+"]] as const).map(([sign, sym]) => (
        <span key={sign} className="row" style={{ gap: 3, alignItems: "center" }}>
          <svg width="16" height="16" aria-hidden="true">
            <circle cx="8" cy="8" r="6" fill={`var(${ORBITAL_COLOR[sign]})`} fillOpacity={0.55} />
          </svg>
          <span className="secondary">{sym}</span>
        </span>
      ))}
    </figure>
  );
}

