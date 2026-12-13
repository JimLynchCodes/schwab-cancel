import { INSTRUCTION_FILTERS } from "../../shared/types";

interface FilterBarProps {
  instructions: string[];
  minRaw: string;
  maxRaw: string;
  minInvalid: boolean;
  maxInvalid: boolean;
  includeUnknownValue: boolean;
  showHidden: boolean;
  hiddenCount: number;
  onToggleInstruction: (instruction: string) => void;
  onMin: (value: string) => void;
  onMax: (value: string) => void;
  onIncludeUnknown: (value: boolean) => void;
  onShowHidden: (value: boolean) => void;
  onClear: () => void;
}

export function FilterBar(props: FilterBarProps) {
  const boundsSet = props.minRaw.trim() !== "" || props.maxRaw.trim() !== "";
  return (
    <section className="panel filters" aria-label="Filters">
      <div className="panel-head">
        <div>
          <p className="kicker">Filters</p>
          <h2>What the buttons are allowed to touch</h2>
        </div>
        <button type="button" className="text-button" onClick={props.onClear}>
          Clear filters
        </button>
      </div>
      <p className="lede">
        Global and per-ticker buttons cancel only the working orders that match these filters, inside the
        account selected above. The count on each button is that set. Orders hidden here are not cancelled.
        A multi-leg or OCO/trigger order matches when any leg matches, and the whole order is cancelled.
      </p>
      <div className="chips" role="group" aria-label="Instruction types">
        {INSTRUCTION_FILTERS.map((instruction) => {
          const active = props.instructions.includes(instruction);
          return (
            <button
              key={instruction}
              type="button"
              className={active ? "chip on" : "chip"}
              aria-pressed={active}
              onClick={() => props.onToggleInstruction(instruction)}
            >
              {instruction}
            </button>
          );
        })}
      </div>
      <p className="hint">
        {props.instructions.length === 0
          ? "No instruction selected, so every instruction is included."
          : "An order is included when any leg matches a selected instruction. Buy-to-open, buy-to-close, sell-to-open, and sell-to-close also match a leg classified that way."}
      </p>
      <div className="bounds">
        <label>
          Min $
          <input
            inputMode="decimal"
            value={props.minRaw}
            onChange={(event) => props.onMin(event.target.value)}
            aria-invalid={props.minInvalid}
            placeholder="No minimum"
          />
        </label>
        <label>
          Max $
          <input
            inputMode="decimal"
            value={props.maxRaw}
            onChange={(event) => props.onMax(event.target.value)}
            aria-invalid={props.maxInvalid}
            placeholder="No maximum"
          />
        </label>
        <label className="check">
          <input
            type="checkbox"
            checked={props.includeUnknownValue}
            disabled={!boundsSet}
            onChange={(event) => props.onIncludeUnknown(event.target.checked)}
          />
          Include unknown value
        </label>
        <label className="check">
          <input
            type="checkbox"
            checked={props.showHidden}
            onChange={(event) => props.onShowHidden(event.target.checked)}
          />
          Show orders hidden by filters{props.hiddenCount > 0 ? ` (${props.hiddenCount})` : ""}
        </label>
      </div>
      {props.minInvalid || props.maxInvalid ? (
        <p className="warn">Enter a non-negative number for min and max. Bulk buttons stay off until that is valid.</p>
      ) : null}
      {!props.minInvalid && !props.maxInvalid && props.minRaw.trim() !== "" && props.maxRaw.trim() !== "" && Number(props.minRaw) > Number(props.maxRaw) ? (
        <p className="warn">Min is above max, so no order matches and every bulk button is at zero.</p>
      ) : null}
      <p className="hint">
        With a min or max set, orders whose dollar value is unknown are left out unless Include unknown value is
        checked. Market orders without a quote are unknown.
      </p>
    </section>
  );
}
