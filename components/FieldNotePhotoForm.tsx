/**
 * Field note + local-only photo form — SURVEM-PS-18
 * D-237/D-239. Split from FieldCaptureForm by the 500-line
 * rule (review M13 additions). Photos compress via canvas
 * before the 5 MB cap; mime type comes from the blob.
 */
"use client";

import { useState } from "react";
import { db } from "../lib/db";
import { addFieldNote } from "../lib/field-capture-check";
import { addFieldPhoto, compressFieldPhoto } from "../lib/field-photos";
import type {
  FieldNoteRecord,
  FieldPhotoMeta,
} from "../lib/field-types";
import { useT } from "../lib/i18n/provider";
import { Bidi, Ltr } from "./Iso";

const inputClass =
  "min-h-12 w-full rounded border border-neutral-700 bg-neutral-900 px-3 py-2 text-base";
const ghostClass =
  "min-h-12 rounded border border-neutral-600 px-4 disabled:opacity-50";

export default function FieldNotePhotoForm({
  projectId,
  taskId,
  datasetId,
  actingUserId,
  disabled,
  notes,
  photos,
  run,
}: {
  projectId: string;
  taskId: string;
  datasetId: string;
  actingUserId: string;
  disabled: boolean;
  notes: FieldNoteRecord[];
  photos: FieldPhotoMeta[];
  run: <T>(
    action: () => Promise<
      { ok: true; value: T } | { ok: false; errors: string[] }
    >,
    onOk?: (value: T) => void,
  ) => Promise<void>;
}) {
  const { t } = useT();
  const [noteText, setNoteText] = useState("");
  return (
    <>
      <fieldset className="grid gap-2">
        <legend className="font-semibold">{t("field.noteTitle")}</legend>
        <textarea className={inputClass} maxLength={2000} value={noteText}
          disabled={disabled}
          onChange={(e) => setNoteText(e.target.value)} />
        <button type="button" className={ghostClass}
          disabled={disabled || noteText.trim() === ""}
          onClick={() => void run(
            () => addFieldNote(projectId, {
              taskId,
              ...(datasetId !== "" ? { datasetId } : {}),
              text: noteText,
            }, db, actingUserId),
            () => setNoteText(""),
          )}>
          {t("field.noteAdd")}
        </button>
        <ul className="grid gap-1 text-sm text-neutral-300">
          {notes.map((note) => (
            <li key={note.id}><Bidi>{note.text}</Bidi></li>
          ))}
        </ul>
      </fieldset>
      <fieldset className="grid gap-2">
        <legend className="font-semibold">{t("field.photoTitle")}</legend>
        <p className="text-sm text-amber-300">{t("field.photoLocalOnly")}</p>
        <label className="grid gap-1 text-sm">
          {t("field.photoAdd")}
          <input type="file" accept="image/*" className={inputClass}
            disabled={disabled}
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file === undefined) return;
              void (async () => {
                const estimate =
                  typeof navigator !== "undefined" &&
                  navigator.storage?.estimate !== undefined
                    ? await navigator.storage.estimate()
                        .catch(() => undefined)
                    : undefined;
                const blob = await compressFieldPhoto(file);
                await run(() => addFieldPhoto(projectId, {
                  taskId, fileName: file.name,
                  mimeType: blob.type, blob,
                  ...(estimate !== undefined
                    ? { storageEstimate: estimate } : {}),
                }, db, actingUserId));
              })();
            }} />
        </label>
        <p className="text-sm text-neutral-300">
          {t("field.photoCount")}: <Ltr>{photos.length}</Ltr> (
          {t("field.photoLocalOnly")})
        </p>
      </fieldset>
    </>
  );
}
