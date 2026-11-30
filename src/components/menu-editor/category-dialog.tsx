"use client";

import { useEffect, useId, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";

import { ItemImageError } from "@/features/item-images/errors";
import { uploadItemImage } from "@/features/item-images/upload";
import type { MenuDocument, MenuItemImage } from "@/features/menu/schema";
import { SUPPORTED_IMAGE_MIME_TYPES } from "@/lib/image-constraints";

import { CategoryNameDescriptionFields, categoryNameProblem } from "./category-fields";

/**
 * The "new category" dialog: name + description with explicit Create/Cancel,
 * so opening "+ Category" and backing out leaves no "New category" row in
 * the document (and no save, sync, or undo entry). Same duplicate-name guard
 * as the category header.
 *
 * Cover photo is upload-on-save: picking a file only stages it in dialog
 * state (with a local preview) and the bytes go up only when Create is
 * pressed — so Cancel never leaves an orphan file in storage. After creation
 * the header's Replace/Remove controls own the cover, exactly as before.
 */
export function CategoryDialog({
  doc,
  canUpload,
  onCreate,
  onClose,
}: {
  doc: MenuDocument;
  /** Signed in: the upload endpoint will authorize the photo. */
  canUpload: boolean;
  /** Create the category and open it on the canvas. */
  onCreate: (input: { name: string; description: string; cover: MenuItemImage | null }) => void;
  /** Back out without creating anything. */
  onClose: () => void;
}) {
  const titleId = useId();
  const nameRef = useRef<HTMLInputElement>(null);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [error, setError] = useState<string | null>(null);
  // Staged cover: a File picked in this dialog, not yet uploaded anywhere.
  const [coverFile, setCoverFile] = useState<File | null>(null);
  // Upload state for the Create press: percent while the bytes go up, a
  // message when they fail (the dialog stays open for a retry).
  const [uploadPercent, setUploadPercent] = useState<number | null>(null);
  const [coverError, setCoverError] = useState<string | null>(null);
  const saving = uploadPercent !== null;
  // False on the server and during hydration, true once mounted on the client.
  const mounted = useSyncExternalStore(
    () => () => {},
    () => true,
    () => false
  );

  // Focus the name on open and return focus to whatever had it before.
  useEffect(() => {
    const returnTo = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    nameRef.current?.focus();
    return () => returnTo?.focus();
  }, []);

  // Local preview for the staged file; revoked when replaced or closed, so
  // backing out leaves no upload and no dangling object URL either.
  const previewUrl = useMemo(
    () => (coverFile ? URL.createObjectURL(coverFile) : null),
    [coverFile]
  );
  useEffect(() => {
    return () => {
      if (previewUrl) URL.revokeObjectURL(previewUrl);
    };
  }, [previewUrl]);

  // Lock body scroll while open.
  useEffect(() => {
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = previous;
    };
  }, []);

  // Escape backs out without creating anything (not mid-upload: the bytes
  // are already going up and the category will follow).
  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape" && uploadPercent === null) {
        event.preventDefault();
        onClose();
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose, uploadPercent]);

  if (!mounted) return null;

  async function submit() {
    if (saving) return;
    const problem = categoryNameProblem(doc, name);
    if (problem) {
      setError(problem);
      return;
    }
    let cover: MenuItemImage | null = null;
    if (coverFile) {
      setCoverError(null);
      setUploadPercent(0);
      try {
        cover = await uploadItemImage(coverFile, {
          onProgress: (percent) => setUploadPercent(percent),
        });
      } catch (uploadError) {
        setCoverError(
          uploadError instanceof ItemImageError
            ? uploadError.message
            : "The cover photo could not be uploaded. Try again."
        );
        setUploadPercent(null);
        return;
      }
      setUploadPercent(null);
    }
    onCreate({ name: name.trim(), description: description.trim(), cover });
  }

  return createPortal(
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <button
        type="button"
        aria-label="Cancel"
        tabIndex={-1}
        disabled={saving}
        onClick={onClose}
        className="absolute inset-0 cursor-default bg-surface-900/40"
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className="relative w-full max-w-sm rounded-2xl bg-surface-base p-5 shadow-xl"
      >
        <h2 id={titleId} className="text-base font-semibold text-ink-900">
          New category
        </h2>
        <form
          className="mt-3 grid gap-3"
          onSubmit={(event) => {
            event.preventDefault();
            void submit();
          }}
        >
          {/* Same name + description fields as the category header, wired as
              drafts until Create — so a tweak here never needs making twice. */}
          <CategoryNameDescriptionFields
            name={name}
            description={description}
            onNameChange={(value) => {
              setName(value);
              if (error) setError(null);
            }}
            onDescriptionChange={setDescription}
            nameError={error}
            nameInputRef={nameRef}
            nameLabel="Name"
          />
          {canUpload && (
            <div className="flex flex-wrap items-center gap-1.5">
              {previewUrl && (
                // eslint-disable-next-line @next/next/no-img-element -- local blob preview, never served or optimized
                <img
                  src={previewUrl}
                  alt=""
                  aria-hidden="true"
                  className="h-10 w-10 shrink-0 rounded-lg border border-line-200 object-cover"
                />
              )}
              <label
                className={`cursor-pointer rounded-full border border-line-300 px-3 py-1 text-xs font-medium text-ink-600 transition-colors hover:border-accent-700 hover:text-accent-900 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-700 ${
                  saving ? "pointer-events-none opacity-60" : ""
                }`}
              >
                {coverFile ? "Replace cover" : "Add cover photo"}
                <input
                  type="file"
                  accept={SUPPORTED_IMAGE_MIME_TYPES.join(",")}
                  aria-label="Cover photo for the new category"
                  className="sr-only"
                  disabled={saving}
                  onChange={(event) => {
                    const file = event.target.files?.[0];
                    event.target.value = "";
                    if (file) {
                      setCoverFile(file);
                      setCoverError(null);
                    }
                  }}
                />
              </label>
              {coverFile && (
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => setCoverFile(null)}
                  className="rounded-full border border-line-300 px-3 py-1 text-xs font-medium text-ink-600 transition-colors hover:border-accent-700 hover:text-accent-900 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-700 disabled:cursor-not-allowed disabled:opacity-40"
                >
                  Remove
                </button>
              )}
              <span className="text-[11px] text-ink-500">
                Optional. Uploaded when you press Create.
              </span>
            </div>
          )}
          {saving && (
            <p role="status" className="text-xs text-ink-500">
              Uploading cover photo… {uploadPercent}%
            </p>
          )}
          {coverError && (
            <p role="alert" className="text-xs text-danger-700">
              {coverError}
            </p>
          )}
          <div className="mt-1 flex justify-end gap-2">
            <button
              type="button"
              disabled={saving}
              onClick={onClose}
              className="rounded-full border border-line-300 px-4 py-2 text-sm font-medium text-ink-700 hover:border-line-500 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-700 disabled:cursor-not-allowed disabled:opacity-40"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="rounded-full bg-accent-700 px-4 py-2 text-sm font-semibold text-on-accent hover:bg-accent-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-700 disabled:cursor-not-allowed disabled:opacity-60"
            >
              {saving ? "Creating…" : "Create category"}
            </button>
          </div>
        </form>
      </div>
    </div>,
    document.body
  );
}
