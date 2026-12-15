import Icon from "../../shared/components/Icon.tsx";

const MAX_DESCRIPTION = 1000;

interface RequirementsFieldsProps {
  enabled: boolean;
  onToggle: (enabled: boolean) => void;
  description: string;
  onDescriptionChange: (value: string) => void;
  textareaId?: string;
  // Staff fill this in for someone else, so they need it in the third person
  toggleLabel?: string;
  // Starts at one line and gets taller with the text, where space is short
  autoGrow?: boolean;
}

export default function RequirementsFields({
  enabled,
  onToggle,
  description,
  onDescriptionChange,
  textareaId = "description",
  toggleLabel = "I have allergies, intolerances or special requests",
  autoGrow = false,
}: RequirementsFieldsProps) {
  return (
    <div className="space-y-3">
      <p className="flex items-center gap-2 text-sm font-semibold uppercase tracking-wider text-green-700">
        <Icon name="info" className="w-5 h-5" />
        Allergies, intolerances &amp; notes
      </p>

      <label
        className={`flex items-center gap-3 rounded-xl border px-4 py-3 text-base cursor-pointer transition ${
          enabled
            ? "border-green-600 bg-green-50 text-green-900"
            : "border-stone-300 bg-white text-stone-700 hover:border-green-600"
        }`}
      >
        <input
          type="checkbox"
          checked={enabled}
          onChange={(e) => onToggle(e.target.checked)}
          className="h-5 w-5 accent-green-600"
        />
        {toggleLabel}
      </label>

      {enabled && (
        <div className="animate-fade-up">
          <label
            htmlFor={textareaId}
            className="mb-1.5 block text-sm font-medium text-stone-600"
          >
            Specify allergies, intolerances or notes
          </label>
          <textarea
            id={textareaId}
            rows={autoGrow ? 1 : 3}
            maxLength={MAX_DESCRIPTION}
            value={description}
            onChange={(e) => onDescriptionChange(e.target.value)}
            placeholder="e.g. peanut allergy, lactose intolerance, vegetarian, high chair"
            className={`w-full rounded-xl border border-stone-300 bg-white px-4 py-3 text-base text-stone-900 placeholder:text-stone-400 shadow-xs transition focus:outline-hidden focus:border-green-600 focus:ring-2 focus:ring-green-600/30${
              autoGrow ? " field-sizing-content resize-none" : ""
            }`}
          />
          <p className="mt-1 text-right text-sm text-stone-400">
            {description.length}/{MAX_DESCRIPTION}
          </p>
        </div>
      )}
    </div>
  );
}
