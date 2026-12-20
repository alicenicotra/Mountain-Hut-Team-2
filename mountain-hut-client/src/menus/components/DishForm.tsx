import { useEffect, useState, type FormEvent } from "react";
import { getDishAllergens } from "../api/menus-api.ts";
import type { Allergen } from "../../booking/types/booking.ts";
import { DISH_COURSES, type CreateDishRequest, type Dish, type DishCourse } from "../types/menu.ts";
import Icon from "../../shared/components/Icon.tsx";
import { inputBase, primaryButton } from "../../shared/styles.ts";
import Notice from "../../shared/components/Notice.tsx";

interface DishFormProps {
  onCreate: (dish: CreateDishRequest) => Promise<Dish>;
  onClose: () => void;
}

export default function DishForm({ onCreate, onClose }: DishFormProps) {
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [course, setCourse] = useState<DishCourse>("MAIN");
  const [allergenIds, setAllergenIds] = useState<number[]>([]);
  const [allergens, setAllergens] = useState<Allergen[]>([]);
  const [loadingAllergens, setLoadingAllergens] = useState(true);
  const [allergenError, setAllergenError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let active = true;
    void getDishAllergens().then((items) => {
      if (active) { setAllergens(items); setAllergenError(null); }
    }).catch(() => {
      if (active) setAllergenError("Could not load allergens. Please retry.");
    }).finally(() => { if (active) setLoadingAllergens(false); });
    return () => { active = false; };
  }, [attempt]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function toggleAllergen(id: number) {
    setAllergenIds((current) => current.includes(id)
      ? current.filter((selected) => selected !== id)
      : [...current, id]);
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!name.trim() || loadingAllergens || allergenError || saving) return;
    setError(null);
    setSaving(true);
    try {
      await onCreate({ name: name.trim(), description: description.trim() || null, course, allergenIds });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save dish");
    } finally {
      setSaving(false);
    }
  }

  return (
    <section aria-label="Define new dish" className="rounded-2xl border border-green-200 bg-green-50/40 p-6 shadow-sm animate-fade-up">
      <div className="mb-5 flex items-start justify-between gap-3">
        <div className="flex items-start gap-3">
          <span className="flex items-center justify-center w-11 h-11 shrink-0 rounded-xl bg-green-100 text-green-800">
            <Icon name="plus" className="w-6 h-6" />
          </span>
          <div>
            <h3 className="text-lg font-semibold text-stone-900">Define new dish</h3>
            <p className="text-base text-stone-600">Add a dish to the list of available dishes.</p>
          </div>
        </div>
        <button type="button" onClick={onClose} aria-label="Close dish form" className="flex items-center justify-center w-9 h-9 rounded-full text-stone-600 transition-colors hover:bg-stone-100 cursor-pointer">
          <Icon name="close" className="w-5 h-5" />
        </button>
      </div>

      <form onSubmit={submit} className="space-y-5">
        <div className="grid gap-5 sm:grid-cols-2">
        <label className="block text-sm font-medium text-stone-700">
          Dish name
          <input required maxLength={100} aria-label="Dish name" value={name} onChange={(event) => setName(event.target.value)} className={`mt-1 block w-full ${inputBase}`} />
        </label>
        <label className="block text-sm font-medium text-stone-700">
          Course type
          <select aria-label="Course type" value={course} onChange={(event) => setCourse(event.target.value as DishCourse)} className={`mt-1 block w-full ${inputBase} cursor-pointer capitalize`}>
            {DISH_COURSES.map((value) => <option key={value} value={value}>{value.toLowerCase()}</option>)}
          </select>
        </label>
        </div>
        <label className="block text-sm font-medium text-stone-700">
          Description (optional)
          <textarea maxLength={1000} value={description} onChange={(event) => setDescription(event.target.value)} rows={2} className={`mt-1 block w-full ${inputBase}`} />
        </label>
        <fieldset disabled={loadingAllergens || !!allergenError || saving}>
          <legend className="text-sm font-medium text-stone-700">Allergens (optional)</legend>
          {loadingAllergens && <p role="status">Loading allergens…</p>}
          {!loadingAllergens && !allergenError && allergens.length === 0 && <p>No allergens in the catalogue.</p>}
          <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-4">
            {allergens.map((allergen) => (
              <label key={allergen.id} className="flex cursor-pointer items-center gap-2 rounded-lg border border-stone-200 bg-white px-3 py-2 text-base text-stone-700">
                <input type="checkbox" checked={allergenIds.includes(allergen.id)} onChange={() => toggleAllergen(allergen.id)} className="w-4 h-4 accent-green-700" />
                {allergen.name}
              </label>
            ))}
          </div>
        </fieldset>
        {allergenError && (
          <div role="alert" className="text-red-700">
            {allergenError}{" "}
            <button type="button" className="underline" onClick={() => {
              setLoadingAllergens(true); setAllergenError(null); setAttempt((value) => value + 1);
            }}>Retry</button>
          </div>
        )}
        <div className="flex justify-end gap-3 pt-2">
          <button type="button" onClick={onClose} className="rounded-lg border border-stone-300 bg-white px-5 py-2.5 text-base font-medium text-stone-700 transition-colors hover:bg-stone-50 cursor-pointer">Cancel</button>
          <button type="submit" disabled={!name.trim() || loadingAllergens || !!allergenError || saving} className={primaryButton}>
            {saving ? "Saving…" : "Save dish"}
          </button>
        </div>
        {error && (
          <Notice>
            {error}
          </Notice>
        )}
      </form>
    </section>
  );
}
