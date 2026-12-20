import { useEffect, useRef, useState } from "react";
import { useNavigate, useParams } from "react-router";
import {
  deleteMenuForSlot,
  editMenuForSlot,
  getAssignedSlotMenus,
} from "../../slots/api/slot-menus-api.ts";
import { getSlot } from "../../slots/api/slots-api.ts";
import type { TimeSlot } from "../../slots/types/slot.ts";
import Icon from "../../shared/components/Icon.tsx";
import ConfirmDialog from "../../shared/components/ConfirmDialog.tsx";
import Notice from "../../shared/components/Notice.tsx";
import PageHeader from "../../shared/components/PageHeader.tsx";
import Spinner from "../../shared/components/Spinner.tsx";
import { primaryButton, sectionCard as card, secondaryButton } from "../../shared/styles.ts";
import { parseDate } from "../../shared/utils/date.ts";
import { createDish, getDishes } from "../api/menus-api.ts";
import DishForm from "../components/DishForm.tsx";
import MenuEditor from "../components/MenuEditor.tsx";
import type { CreateDishRequest, Dish, Menu } from "../types/menu.ts";

interface LoadedSlotMenus {
  key: string;
  slot: TimeSlot | null;
  menus: Menu[];
  dishes: Dish[];
  error: string | null;
}

function routeId(value: string | undefined): number | null {
  if (!value || !/^[1-9]\d*$/.test(value)) return null;
  const id = Number(value);
  return Number.isSafeInteger(id) ? id : null;
}

function errorMessage(error: unknown, fallback: string): string {
  return error instanceof Error ? error.message : fallback;
}

function slotDescription(slot: TimeSlot): string {
  const date = parseDate(slot.date).toLocaleDateString("en-GB");
  return `${slot.from} → ${slot.to} on ${date}`;
}

export default function ManageSlotMenusPage() {
  const { slotId: slotIdParam } = useParams();
  const navigate = useNavigate();
  const slotId = routeId(slotIdParam);
  const [loaded, setLoaded] = useState<LoadedSlotMenus | null>(null);
  const [expandedMenuId, setExpandedMenuId] = useState<number | null>(null);
  const [showDishForm, setShowDishForm] = useState(false);
  const [dishFormRequest, setDishFormRequest] = useState(0);
  const dishFormRef = useRef<HTMLDivElement>(null);
  const [reload, setReload] = useState(0);
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [confirmDeleteMenuId, setConfirmDeleteMenuId] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  const requestKey = `${slotIdParam ?? ""}/${reload}`;
  const invalidRoute = slotId === null;
  const currentLoad = loaded?.key === requestKey ? loaded : null;
  const loading = !invalidRoute && currentLoad === null;
  const loadError = invalidRoute
    ? "The slot ID in the page address is invalid."
    : currentLoad?.error ?? null;
  const slot = currentLoad?.slot ?? null;
  const assignedMenus = currentLoad?.menus;
  const dishes = currentLoad?.dishes ?? [];
  const confirmedMenu = assignedMenus?.find((menu) => menu.id === confirmDeleteMenuId) ?? null;

  useEffect(() => {
    const form = dishFormRef.current;
    if (dishFormRequest === 0 || !form) return;

    const reduceMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    form.scrollIntoView({ behavior: reduceMotion ? "auto" : "smooth", block: "start" });
    form.querySelector<HTMLInputElement>("input")?.focus({ preventScroll: true });
  }, [dishFormRequest]);

  useEffect(() => {
    let active = true;
    if (slotId === null) return;

    void Promise.all([getSlot(slotId), getAssignedSlotMenus(slotId), getDishes()])
      .then(([selectedSlot, slotMenus, availableDishes]) => {
        if (!active) return;
        setLoaded({
          key: requestKey,
          slot: selectedSlot,
          menus: slotMenus,
          dishes: availableDishes,
          error: null,
        });
      })
      .catch((loadFailure: unknown) => {
        if (active) {
          setLoaded({
            key: requestKey,
            slot: null,
            menus: [],
            dishes: [],
            error: errorMessage(loadFailure, "Could not load this slot's menus."),
          });
        }
      });

    return () => {
      active = false;
    };
  }, [requestKey, slotId]);

  async function saveMenu(menuId: number, name: string, dishIds: number[]) {
    if (slotId === null) throw new Error("The slot ID is invalid.");
    setSaving(true);
    setError(null);
    setSuccess(null);
    try {
      const result = await editMenuForSlot(slotId, menuId, { name, dishes: dishIds });
      const updatedDishes = result.dishIds
        .map((id) => dishes.find((dish) => dish.id === id))
        .filter((dish): dish is Dish => dish !== undefined);
      const updatedMenu: Menu = {
        id: result.id,
        name: result.name,
        type: result.type,
        dishes: updatedDishes,
      };
      setLoaded((current) => {
        if (current?.key !== requestKey || !current.slot) return current;
        return {
          ...current,
          menus: current.menus.map((menu) => menu.id === menuId ? updatedMenu : menu),
        };
      });
      setExpandedMenuId(result.id);
      setSuccess(`"${result.name}" updated for slot ${slotId}.`);
    } finally {
      setSaving(false);
    }
  }

  async function addDish(input: CreateDishRequest): Promise<Dish> {
    const dish = await createDish(input);
    setLoaded((current) => current?.key === requestKey
      ? { ...current, dishes: [...current.dishes, dish] }
      : current);
    setShowDishForm(false);
    setSuccess(`Dish "${dish.name}" added. You can now select it in a course.`);
    return dish;
  }

  async function removeMenu(menuId: number) {
    if (deleting || slotId === null) return;
    setDeleting(true);
    setError(null);
    setSuccess(null);
    try {
      await deleteMenuForSlot(slotId, menuId);
      setLoaded((current) => {
        if (current?.key !== requestKey || !current.slot) return current;
        return {
          ...current,
          menus: current.menus.filter((menu) => menu.id !== menuId),
        };
      });
      setExpandedMenuId(null);
      setConfirmDeleteMenuId(null);
      setSuccess("Menu removed from this slot.");
    } catch (deleteFailure: unknown) {
      setConfirmDeleteMenuId(null);
      setError(errorMessage(deleteFailure, "Could not remove this menu from the slot."));
    } finally {
      setDeleting(false);
    }
  }

  return (
    <div className="relative left-1/2 w-[min(60rem,calc(100vw-2rem))] -translate-x-1/2 space-y-6">
      <PageHeader
        icon="book"
        eyebrow="Staff · Planning"
        title="Manage slot menus"
        subtitle={slot ? `Menus for slot ${slotDescription(slot)}.` : "Choose a menu assigned to this slot to edit it."}
      />

      <section className={`${card} space-y-4`} aria-labelledby="slot-menus-heading">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 id="slot-menus-heading" className="text-lg font-semibold text-stone-900">
            Menus for this slot
          </h2>
          <button type="button" onClick={() => navigate(-1)} className={secondaryButton}>
            <Icon name="chevronLeft" className="h-4 w-4" />
            Back
          </button>
        </div>
        {loading ? (
          <p role="status" className="flex items-center gap-3 text-stone-500">
            <Spinner />
            Loading slot menus…
          </p>
        ) : loadError ? (
          <div role="alert" className="space-y-3">
            <p>{loadError}</p>
            <button type="button" onClick={() => setReload((count) => count + 1)} className={primaryButton}>
              <Icon name="repeat" className="h-5 w-5" />
              Retry
            </button>
          </div>
        ) : slot ? (
          <>
            {error && <Notice>{error}</Notice>}
            {success && <Notice tone="success">{success}</Notice>}
            {assignedMenus == null ? (
              <Notice tone="warning">Menu information is unavailable for this slot.</Notice>
            ) : assignedMenus.length === 0 ? (
              <p className="rounded-xl border-2 border-dashed border-stone-300 px-4 py-6 text-center text-stone-500">
                No menus are assigned to this slot.
              </p>
            ) : (
              <ul className="space-y-3">
                {assignedMenus.map((assignedMenu) => {
                  const expanded = expandedMenuId === assignedMenu.id;
                  const editorId = `slot-${slot.id}-menu-${assignedMenu.id}-editor`;

                  return (
                    <li key={assignedMenu.id} className="overflow-hidden rounded-xl border border-stone-200 bg-white">
                      <button
                        type="button"
                        aria-expanded={expanded}
                        aria-controls={editorId}
                        onClick={() => {
                          setExpandedMenuId(expanded ? null : assignedMenu.id);
                          setError(null);
                          setSuccess(null);
                        }}
                        className="flex w-full items-center gap-3 px-4 py-3 text-left transition-colors hover:bg-green-50"
                      >
                        <Icon name="book" className="h-5 w-5 text-green-700" />
                        <span className="min-w-0 flex-1 font-medium text-stone-900">{assignedMenu.name}</span>
                        <span className={`rounded-full px-2 py-0.5 text-xs ${
                          assignedMenu.type === "TEMPLATE"
                            ? "bg-stone-100 text-stone-600"
                            : "bg-amber-100 text-amber-800"
                        }`}>
                          {assignedMenu.type === "TEMPLATE" ? "Default" : "Custom"}
                        </span>
                        <Icon name="chevronRight" className={`h-4 w-4 text-stone-500 transition-transform ${expanded ? "rotate-90" : ""}`} />
                      </button>

                      {expanded && (
                        <div id={editorId} className="border-t border-stone-200 p-4">
                          <MenuEditor
                            key={`slot-${slot.id}-menu-${assignedMenu.id}`}
                            menu={assignedMenu}
                            dishes={dishes}
                            createCopy={false}
                            title={`Edit menu ${assignedMenu.name} for slot ${slotDescription(slot)}`}
                            description="Changes apply to this slot only. The original menu remains unchanged."
                            saveLabel="Edit menu"
                            onSave={(name, dishIds) => saveMenu(assignedMenu.id, name, dishIds)}
                            onNewDish={() => {
                              setShowDishForm(true);
                              setDishFormRequest((request) => request + 1);
                            }}
                            onDelete={() => setConfirmDeleteMenuId(assignedMenu.id)}
                            deleteLabel="Delete Menu"
                            deleteDisabled={saving || deleting}
                          />
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
            {showDishForm && (
              <div ref={dishFormRef}>
                <DishForm onCreate={addDish} onClose={() => setShowDishForm(false)} />
              </div>
            )}
          </>
        ) : null}
      </section>

      <ConfirmDialog
        open={confirmDeleteMenuId !== null}
        title="Remove menu from this slot?"
        message={`This removes "${confirmedMenu?.name ?? "this menu"}" from slot ${slot ? slotDescription(slot) : slotId ?? ""} only.`}
        confirmLabel={deleting ? "Removing…" : "Remove menu"}
        cancelLabel="Keep menu"
        onConfirm={() => {
          if (confirmDeleteMenuId !== null) void removeMenu(confirmDeleteMenuId);
        }}
        onCancel={() => { if (!deleting) setConfirmDeleteMenuId(null); }}
      />
    </div>
  );
}
