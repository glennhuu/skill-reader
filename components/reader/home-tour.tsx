import { getMessages, type Messages } from "@/lib/i18n";
import type { UiLocale } from "@/lib/i18n/locale";

const sourceFile = "SKILL.md";
const exampleName = "docx-comments";

// Excerpts from eval/golden-set/docx-comments/SKILL.md.
const evidenceRows = [
  {
    key: "inputOutput",
    start: 8,
    lines: [
      <><b>Input:</b> Draft DOCX</>,
      <><b>Output:</b> Reviewed DOCX</>,
    ],
  },
  {
    key: "branch",
    start: 17,
    lines: [
      <>{"- "}<b>If tracked changes exist</b>, Compare revisions.</>,
      <>{"- "}<b>Otherwise</b> review comments, Save reviewed file.</>,
    ],
  },
  {
    key: "scripts",
    start: 23,
    lines: [
      <><em>python</em> scripts/review.py</>,
      <><em>python</em> scripts/report.py</>,
    ],
  },
] as const;

function WorkflowMap({ copy }: { copy: Messages["home"]["workflow"] }) {
  return <svg className="home-workflow-map" viewBox="0 0 1000 212" role="img" aria-label={copy.diagram}>
    <defs>
      <marker id="home-flow-arrow" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="5" markerHeight="5" orient="auto">
        <path d="M0 0 8 4 0 8z" fill="#567e6b" />
      </marker>
      <g id="home-flow-file">
        <path d="M0 0h36l14 14v53H0z" fill="#fffdf6" stroke="#416b56" strokeWidth="1.6" />
        <path d="M36 0v14h14" fill="#d3e0c9" stroke="#416b56" strokeWidth="1.5" />
        <path d="M9 25h29m-29 7h23m-23 7h18" stroke="#8ca38d" strokeWidth="2" strokeLinecap="round" />
      </g>
    </defs>
    <g fill="none" stroke="#638570" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" markerEnd="url(#home-flow-arrow)">
      <path d="M131 108h99" />
      <path d="M369 108h50" />
      <path d="M440 90v-27q0-12 12-12h100" />
      <path d="M440 126v27q0 12 12 12h100" />
      <path d="M705 51h35q12 0 12 12v33q0 12 12 12h76" />
      <path d="M705 165h35q12 0 12-12v-33q0-12 12-12h76" />
    </g>
    <g transform="translate(62 62)">
      <use href="#home-flow-file" transform="rotate(-9 25 60) translate(-6 -3)" />
      <g transform="rotate(4 25 60)">
        <use href="#home-flow-file" />
        <rect x="-7" y="47" width="45" height="17" rx="3" fill="#e8edda" stroke="#69866b" />
        <text x="15" y="59" textAnchor="middle" className="home-workflow-filetype">DOCX</text>
      </g>
    </g>
    <text x="87" y="159" textAnchor="middle" className="home-workflow-label">{copy.draft}</text>
    <text x="87" y="180" textAnchor="middle" className="home-workflow-caption">{copy.input}</text>
    <rect x="231" y="82" width="138" height="52" rx="8" fill="#fffef7" stroke="#7b9d7d" />
    <path className="home-workflow-comment" d="M251 100h18v13h-10l-5 4v-4h-3z" fill="#dbe9d3" stroke="#567c5c" strokeWidth="1.4" />
    <text x="312" y="114" textAnchor="middle" className="home-workflow-label">{copy.locate}</text>
    <path d="m440 87 21 21-21 21-21-21z" fill="#c7dc9f" stroke="#617e4d" strokeWidth="1.6" />
    <text x="497" y="44" textAnchor="middle" className="home-workflow-caption">{copy.tracked}</text>
    <text x="497" y="186" textAnchor="middle" className="home-workflow-caption">{copy.untracked}</text>
    <rect x="553" y="27" width="152" height="48" rx="8" fill="#dceacb" stroke="#689361" />
    <rect x="553" y="141" width="152" height="48" rx="8" fill="#fffef7" stroke="#7b9d7d" />
    <text x="629" y="57" textAnchor="middle" className="home-workflow-label">{copy.compare}</text>
    <text x="629" y="171" textAnchor="middle" className="home-workflow-label">{copy.review}</text>
    <circle cx="760" cy="108" r="3.5" fill="#51785d" />
    <g transform="translate(870 62)">
      <path d="M-4 5h36l14 14v53H-4z" fill="#d0ddc5" stroke="#6c8b72" />
      <use href="#home-flow-file" />
      <circle cx="43" cy="54" r="13" fill="#176553" stroke="#fafbf7" strokeWidth="2.5" />
      <path d="m37 54 4 4 8-9" fill="none" stroke="#fff" strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />
    </g>
    <text x="898" y="159" textAnchor="middle" className="home-workflow-label">{copy.reviewed}</text>
    <text x="898" y="180" textAnchor="middle" className="home-workflow-caption">{copy.output}</text>
  </svg>;
}

export function HomeTour({ locale }: { locale: UiLocale }) {
  const { workflow, evidence } = getMessages(locale).home;

  return <>
    <section className="home-wrap home-tour" aria-labelledby="home-workflow-heading">
      <h2 id="home-workflow-heading">{workflow.heading}</h2>
      <p className="home-tour-intro">{workflow.intro}</p>
      <figure className="home-workflow">
        <figcaption>
          <strong>{workflow.example}</strong>
          <code>{exampleName} / {sourceFile}</code>
        </figcaption>
        <WorkflowMap copy={workflow} />
        <div className="home-workflow-compact" role="img" aria-label={workflow.diagram}>
          <div className="home-workflow-node"><small>{workflow.input}</small>{workflow.draft}</div>
          <div className="home-workflow-step">{workflow.locate}</div>
          <div className="home-workflow-branches">
            <div><small>{workflow.tracked}</small>{workflow.compare}</div>
            <div><small>{workflow.untracked}</small>{workflow.review}</div>
          </div>
          <div className="home-workflow-node"><small>{workflow.output}</small>{workflow.reviewed}</div>
        </div>
      </figure>
    </section>
    <section className="home-wrap home-tour" aria-labelledby="home-evidence-heading">
      <h2 id="home-evidence-heading">{evidence.heading}</h2>
      <figure className="home-evidence" aria-label={evidence.caption}>
        <figcaption className="home-evidence-pair">
          <span className="home-evidence-file"><code>{sourceFile}</code> <small>{exampleName}</small></span>
          <span className="home-evidence-result">{evidence.result}</span>
        </figcaption>
        {evidenceRows.map(({ key, start, lines }) => (
          <div className="home-evidence-pair" key={key}>
            <div className="home-evidence-source" lang="en">
              {lines.map((line, index) => (
                <div key={start + index}>
                  <span>{String(start + index).padStart(2, "0")}</span>
                  <code>{line}</code>
                </div>
              ))}
            </div>
            <div className="home-evidence-reading">
              <h3>{evidence[key].title} <small>L{start}–{start + lines.length - 1}</small></h3>
              <p>{evidence[key].text}</p>
            </div>
          </div>
        ))}
      </figure>
    </section>
  </>;
}
