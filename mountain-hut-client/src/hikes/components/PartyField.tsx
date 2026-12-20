import Icon from "../../shared/components/Icon.tsx";
import {
  MAX_MEMBER_NAME_LENGTH,
  MAX_MEMBER_PHONE_LENGTH,
  MAX_PARTY_SIZE,
  partyHint,
  type PartyMemberDraft,
} from "../utils/hike-party.ts";

interface PartyFieldProps {
  partySize: number;
  members: PartyMemberDraft[];
  onPartySizeChange: (partySize: number) => void;
  onMembersChange: (members: PartyMemberDraft[]) => void;
  inputClass: string;
}

const stepButton =
  "px-5 text-2xl text-stone-600 transition-colors hover:bg-green-50 hover:text-green-800 disabled:opacity-40 disabled:hover:bg-transparent cursor-pointer";

const fieldLabel = "block text-sm font-medium text-stone-600 mb-1";

// MH-217: who is on the hike. The party size counts the hiker; naming the
// other members is optional (none, some or all of them).
export default function PartyField({
  partySize,
  members,
  onPartySizeChange,
  onMembersChange,
  inputClass,
}: PartyFieldProps) {
  // The party cannot shrink below the members already listed
  const minSize = members.length + 1;
  const full = members.length >= partySize - 1;

  function addMember() {
    if (full) return;
    const key = members.reduce((max, member) => Math.max(max, member.key), 0) + 1;
    onMembersChange([...members, { key, name: "", surname: "", phone: "" }]);
  }

  function updateMember(key: number, field: "name" | "surname" | "phone", value: string) {
    onMembersChange(members.map((m) => (m.key === key ? { ...m, [field]: value } : m)));
  }

  return (
    <div>
      <label
        htmlFor="partySize"
        className="flex items-center gap-2 text-sm font-semibold uppercase tracking-wider text-green-700 mb-1.5"
      >
        <Icon name="users" className="w-5 h-5" />
        Party size
      </label>
      <div className="flex items-stretch h-12 rounded-xl border border-stone-300 bg-white shadow-xs overflow-hidden focus-within:border-green-600 focus-within:ring-2 focus-within:ring-green-600/30">
        <button
          type="button"
          aria-label="Decrease party size"
          onClick={() => onPartySizeChange(Math.max(minSize, partySize - 1))}
          disabled={partySize <= minSize}
          className={stepButton}
        >
          −
        </button>
        <div className="relative flex-1 border-x border-stone-200">
          <span className="absolute left-4 top-1/2 -translate-y-1/2 text-stone-400 pointer-events-none">
            <Icon name="users" className="w-5 h-5" />
          </span>
          <input
            id="partySize"
            type="number"
            min={minSize}
            max={MAX_PARTY_SIZE}
            value={partySize === 0 ? "" : partySize}
            onChange={(e) => onPartySizeChange(Number(e.target.value))}
            className="w-full h-full py-2 pl-12 pr-3 text-lg font-semibold text-stone-900 bg-transparent focus:outline-hidden [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
          />
        </div>
        <button
          type="button"
          aria-label="Increase party size"
          onClick={() => onPartySizeChange(Math.min(MAX_PARTY_SIZE, partySize + 1))}
          disabled={partySize >= MAX_PARTY_SIZE}
          className={stepButton}
        >
          +
        </button>
      </div>
      <p className="mt-1 text-sm text-stone-500">
        Everyone on the hike, you included.
        {members.length > 0 && full && " Remove a member to make the party smaller."}
      </p>

      {members.length > 0 && (
        <ul aria-label="Party members" className="mt-3 space-y-3">
          {members.map((member, i) => {
            const n = i + 1;
            const id = `member-${member.key}`;
            return (
              <li key={member.key} className="animate-pop-in">
                <div
                  role="group"
                  aria-labelledby={`${id}-title`}
                  className="rounded-xl border border-stone-200 bg-stone-50/60 p-3"
                >
                  <div className="mb-2 flex items-center justify-between">
                    <p id={`${id}-title`} className="text-sm font-semibold text-stone-700">Member {n}</p>
                    <button
                      type="button"
                      aria-label={`Remove member ${n}`}
                      onClick={() => onMembersChange(members.filter((m) => m.key !== member.key))}
                      className="flex items-center justify-center w-7 h-7 rounded-full text-stone-500 transition-colors hover:bg-red-50 hover:text-red-700 cursor-pointer"
                    >
                      <Icon name="trash" className="w-4 h-4" />
                    </button>
                  </div>
                  <div className="grid gap-2 sm:grid-cols-2">
                    <div>
                      <label htmlFor={`${id}-name`} className={fieldLabel}>Name</label>
                      <input
                        id={`${id}-name`}
                        required
                        maxLength={MAX_MEMBER_NAME_LENGTH}
                        value={member.name}
                        onChange={(e) => updateMember(member.key, "name", e.target.value)}
                        className={inputClass}
                      />
                    </div>
                    <div>
                      <label htmlFor={`${id}-surname`} className={fieldLabel}>Surname (optional)</label>
                      <input
                        id={`${id}-surname`}
                        maxLength={MAX_MEMBER_NAME_LENGTH}
                        value={member.surname}
                        onChange={(e) => updateMember(member.key, "surname", e.target.value)}
                        className={inputClass}
                      />
                    </div>
                    <div className="sm:col-span-2">
                      <label htmlFor={`${id}-phone`} className={fieldLabel}>Phone (optional)</label>
                      <input
                        id={`${id}-phone`}
                        type="tel"
                        inputMode="tel"
                        maxLength={MAX_MEMBER_PHONE_LENGTH}
                        value={member.phone}
                        onChange={(e) => updateMember(member.key, "phone", e.target.value)}
                        placeholder="+39 333 123 4567"
                        className={inputClass}
                      />
                    </div>
                  </div>
                </div>
              </li>
            );
          })}
        </ul>
      )}

      <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
        <p aria-live="polite" className="text-sm text-stone-500">{partyHint(partySize, members)}</p>
        {partySize > 1 && (
          <button
            type="button"
            onClick={addMember}
            disabled={full}
            className="inline-flex items-center gap-1.5 rounded-xl border border-stone-300 bg-white px-4 py-1.5 text-base font-semibold text-stone-700 transition-colors hover:border-green-600 hover:text-green-700 disabled:cursor-not-allowed disabled:opacity-40 cursor-pointer"
          >
            <Icon name="plus" className="w-4 h-4" />
            Add member
          </button>
        )}
      </div>
    </div>
  );
}
