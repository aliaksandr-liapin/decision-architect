import type {
  DecisionOption,
  DecisionRecord,
  EvidenceItem,
} from "../types";

export interface DecisionViewProps {
  record: DecisionRecord;
}

function formatValue(value: EvidenceItem["value"]): string {
  if (value === null) return "";
  return String(value);
}

function EvidenceRow({ item }: { item: EvidenceItem }) {
  const hasValue = item.value !== null;
  const { sourceUrl } = item.source;
  return (
    <tr>
      <th scope="row">{item.field}</th>
      <td>
        {hasValue ? (
          <a href={sourceUrl} target="_blank" rel="noopener noreferrer">
            {formatValue(item.value)}
          </a>
        ) : (
          <span>no data</span>
        )}
      </td>
      <td>
        <a href={sourceUrl} target="_blank" rel="noopener noreferrer">
          Verify ↗
        </a>
      </td>
    </tr>
  );
}

function OptionBlock({ option }: { option: DecisionOption }) {
  return (
    <section aria-label={`Evidence for ${option.schoolName}`}>
      <h3>
        {option.schoolName}{" "}
        <small>(confidence {option.optionConfidence})</small>
      </h3>
      <table>
        <caption>Cited evidence (every value links to its source)</caption>
        <thead>
          <tr>
            <th scope="col">Field</th>
            <th scope="col">Value</th>
            <th scope="col">Source</th>
          </tr>
        </thead>
        <tbody>
          {option.evidence.map((item) => (
            <EvidenceRow
              key={`${item.field}-${item.source.scorecardField}`}
              item={item}
            />
          ))}
        </tbody>
      </table>
    </section>
  );
}

export function DecisionView({ record }: DecisionViewProps) {
  const chosenOption = record.options.find(
    (o) => o.schoolId === record.chosen.schoolId,
  );
  const { modelConfidence, dataCompleteness } = record.overallConfidence;

  return (
    <article aria-label="Decision result">
      <h2>
        Chosen: {chosenOption?.schoolName ?? record.chosen.schoolId}
      </h2>
      <p>{record.chosen.rationale}</p>

      <dl>
        <dt>Model confidence</dt>
        <dd>{modelConfidence}</dd>
        <dt>Data completeness</dt>
        <dd>{dataCompleteness}</dd>
      </dl>

      {record.options.map((option) => (
        <OptionBlock key={option.schoolId} option={option} />
      ))}
    </article>
  );
}
