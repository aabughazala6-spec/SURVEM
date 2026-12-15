/**
 * Phone GPS assistant — SURVEM-PS-18 D-238.
 *
 * A Geolocation reading (WGS84) is converted to the capture
 * dataset's CRS through the PS-09 chain and proposed to the
 * operator with its device accuracy; saving records the
 * accuracy + reading time + raw reading on the point
 * (`PointGpsMark`) and marks it "phone GPS" everywhere.
 *
 * Egypt 1907 (EPSG:22992): conversion touching it is
 * unvalidated (D-99) and a stored field coordinate is data,
 * not a readout — so GPS capture into an Egypt 1907 dataset
 * is BLOCKED by name, exactly like converted export. Manual
 * entry in Egypt 1907 coordinates stays available.
 */
import { convertCoordinate } from "./crs-engine";
import { isCrsId } from "./crs-types";
import type { PointGpsMark } from "./types";
import type { ValidationResult } from "./validation";

export interface PhoneGpsReading {
  latitude: number;
  longitude: number;
  /** Device-reported horizontal accuracy, metres. */
  accuracyM: number;
  /** Epoch ms of the reading. */
  capturedAt: number;
  /** Ellipsoidal altitude when the device reports it. */
  altitudeM?: number | null;
}

export interface PhoneGpsProposal {
  easting: number;
  northing: number;
  /** Suggested elevation (ellipsoidal, declared) or null. */
  elevation: number | null;
  heightKind: "ellipsoidal" | "unknown";
  gps: PointGpsMark;
}

/**
 * Convert a phone reading into a capture proposal for a
 * dataset CRS. Pure apart from the PS-09 engine; every
 * refusal is named.
 */
export function phoneGpsProposal(
  reading: PhoneGpsReading,
  datasetCrsId: string,
): ValidationResult<PhoneGpsProposal> {
  if (
    !Number.isFinite(reading.latitude) ||
    reading.latitude < -90 ||
    reading.latitude > 90 ||
    !Number.isFinite(reading.longitude) ||
    reading.longitude < -180 ||
    reading.longitude > 180 ||
    !Number.isFinite(reading.accuracyM) ||
    reading.accuracyM <= 0 ||
    reading.accuracyM > 10000 ||
    !Number.isFinite(reading.capturedAt) ||
    reading.capturedAt < 0
  ) {
    return {
      ok: false,
      errors: [
        "field-gps-invalid: phone GPS reading is missing or out of range (latitude/longitude/accuracy/time) — no coordinate was proposed",
      ],
    };
  }
  if (!isCrsId(datasetCrsId)) {
    return {
      ok: false,
      errors: [
        `field-gps-invalid: dataset CRS "${datasetCrsId}" is not in the declared catalog — no conversion is guessed`,
      ],
    };
  }
  if (datasetCrsId === "EPSG:22992") {
    return {
      ok: false,
      errors: [
        "field-gps-egypt1907-blocked: phone GPS conversion into Egypt 1907 (EPSG:22992) is blocked while its parameters are unvalidated (D-99/D-238) — enter the coordinate manually in Egypt 1907, or capture into a WGS84/UTM dataset",
      ],
    };
  }
  try {
    const result = convertCoordinate(
      {
        kind: "geographic",
        longitude: reading.longitude,
        latitude: reading.latitude,
      },
      "EPSG:4326",
      datasetCrsId,
    );
    const coordinate = result.coordinate;
    const easting =
      coordinate.kind === "projected"
        ? coordinate.easting
        : coordinate.longitude;
    const northing =
      coordinate.kind === "projected"
        ? coordinate.northing
        : coordinate.latitude;
    const hasAltitude =
      reading.altitudeM !== undefined &&
      reading.altitudeM !== null &&
      Number.isFinite(reading.altitudeM);
    return {
      ok: true,
      value: {
        easting,
        northing,
        elevation: hasAltitude ? (reading.altitudeM as number) : null,
        heightKind: hasAltitude ? "ellipsoidal" : "unknown",
        gps: {
          source: "phone",
          accuracyM: reading.accuracyM,
          capturedAt: reading.capturedAt,
          latitude: reading.latitude,
          longitude: reading.longitude,
        },
      },
    };
  } catch (caught) {
    return {
      ok: false,
      errors: [
        `field-gps-invalid: phone GPS conversion refused — ${caught instanceof Error ? caught.message : String(caught)}`,
      ],
    };
  }
}

/**
 * Read one Geolocation position (browser). Resolves a named
 * refusal instead of throwing; the UI shows it verbatim.
 */
export function readPhoneGps(): Promise<ValidationResult<PhoneGpsReading>> {
  return new Promise((resolve) => {
    if (
      typeof navigator === "undefined" ||
      navigator.geolocation === undefined
    ) {
      resolve({
        ok: false,
        errors: [
          "field-gps-unavailable: this device/browser does not provide Geolocation — enter the coordinate manually",
        ],
      });
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (position) => {
        resolve({
          ok: true,
          value: {
            latitude: position.coords.latitude,
            longitude: position.coords.longitude,
            accuracyM: position.coords.accuracy,
            capturedAt: position.timestamp,
            altitudeM: position.coords.altitude,
          },
        });
      },
      (error) => {
        resolve({
          ok: false,
          errors: [
            `field-gps-unavailable: phone GPS reading failed (${error.message}) — enter the coordinate manually`,
          ],
        });
      },
      { enableHighAccuracy: true, timeout: 20000, maximumAge: 0 },
    );
  });
}
