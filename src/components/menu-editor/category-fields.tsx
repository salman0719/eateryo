"use client";

import type { Ref } from "react";

import { isCategoryNameTaken } from "@/features/menu/menu-utils";
import type { MenuDocument } from "@/features/menu/schema";

import { fieldInputClassName } from "./fields";

/**
 * The category name + description fields, shared by the category header (the
 * editor for a category that already exists) and the new-category dialog.
 * One component, so a label, placeholder, or styling tweak lands in both
 * places at once instead of being made twice.
 *
 * The fields are controlled: the caller owns the draft text. The header
 * commits its drafts on blur/Enter; the dialog holds them until Create.
 * Validation lives in `categoryNameProblem` below, so both callers enforce
 * the same empty + duplicate-name guard with the same message.
 */

/** Empty + duplicate-name guard; null when the name is usable. */
export function categoryNameProblem(
  doc: MenuDocument,
  name: string,
  excludeId?: string
): string | null {
  const trimmed = name.trim();
  if (!trimmed) return "Give the category a name.";
  if (isCategoryNameTaken(doc, trimmed, excludeId))
    return `There is already a category called “${trimmed}”.`;
  return null;
}

export function CategoryNameDescriptionFields({
  name,
  description,
  onNameChange,
  onDescriptionChange,
  onNameBlur,
  onDescriptionBlur,
  onNameKeyDown,
  onDescriptionKeyDown,
  nameError,
  nameInputRef,
  nameLabel,
  descriptionPlaceholder = "Shown under the heading on the diner page (optional)",
}: {
  name: string;
  description: string;
  onNameChange: (value: string) => void;
  onDescriptionChange: (value: string) => void;
  onNameBlur?: () => void;
  onDescriptionBlur?: () => void;
  onNameKeyDown?: (event: React.KeyboardEvent) => void;
  onDescriptionKeyDown?: (event: React.KeyboardEvent) => void;
  /** Validation message under the name field, if any. */
  nameError?: string | null;
  nameInputRef?: Ref<HTMLInputElement>;
  /** The header names which category; the dialog just says Name. */
  nameLabel: string;
  descriptionPlaceholder?: string;
}) {
  return (
    <div className="grid min-w-0 flex-1 gap-2">
      <label className="block">
        <span className="mb-1 block text-xs font-medium text-ink-500">{nameLabel}</span>
        <input
          ref={nameInputRef}
          type="text"
          value={name}
          onChange={(event) => onNameChange(event.target.value)}
          onBlur={onNameBlur}
          onKeyDown={onNameKeyDown}
          placeholder="e.g. Mains"
          aria-label="Category name"
          className={[fieldInputClassName, nameError ? "border-danger-500" : ""].join(" ")}
        />
        {nameError && (
          <span role="alert" className="mt-0.5 block text-xs text-danger-700">
            {nameError}
          </span>
        )}
      </label>
      <label className="block">
        <span className="mb-1 block text-xs font-medium text-ink-500">Description</span>
        <input
          type="text"
          value={description}
          onChange={(event) => onDescriptionChange(event.target.value)}
          onBlur={onDescriptionBlur}
          onKeyDown={onDescriptionKeyDown}
          placeholder={descriptionPlaceholder}
          aria-label="Category description"
          className={fieldInputClassName}
        />
      </label>
    </div>
  );
}
