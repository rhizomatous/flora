import type { Preferences } from "./settings-schemas";

export type EditablePreferences = Omit<Preferences, "inlineDiffBytes" | "messageBytes">;
export type PreferencePage = "notifications" | "security" | "chats" | "system";
export type NumericPreference = Exclude<
  keyof EditablePreferences,
  "authorName" | "authorEmail" | "sound"
>;

type Unit = { label: string; factor: number };
const durations: Unit[] = [
  { label: "days", factor: 86_400 },
  { label: "hours", factor: 3600 },
  { label: "minutes", factor: 60 },
  { label: "seconds", factor: 1 },
];
export const preferenceFields: {
  name: NumericPreference;
  label: string;
  page: PreferencePage;
  min: number;
  max: number;
  step?: number;
  units?: Unit[];
}[] = [
  { name: "maxRunning", label: "Maximum running machines", page: "system", min: 1, max: 1000 },
  { name: "cpus", label: "CPUs per machine", page: "chats", min: 0.1, max: 256, step: 0.1 },
  {
    name: "memoryBytes",
    label: "Memory per machine",
    page: "chats",
    min: 67_108_864,
    max: 1_099_511_627_776,
    units: [
      { label: "GiB", factor: 1_073_741_824 },
      { label: "MiB", factor: 1_048_576 },
      { label: "bytes", factor: 1 },
    ],
  },
  { name: "pidsLimit", label: "Processes per machine", page: "chats", min: 16, max: 65_536 },
  {
    name: "setupSeconds",
    label: "Setup timeout",
    page: "chats",
    min: 1,
    max: 86_400,
    units: durations,
  },
  {
    name: "activitySeconds",
    label: "Continuous work limit",
    page: "system",
    min: 1,
    max: 604_800,
    units: durations,
  },
  {
    name: "sessionSeconds",
    label: "Session duration",
    page: "security",
    min: 300,
    max: 31_536_000,
    units: durations,
  },
];

/** Uses the largest exact unit so existing values round-trip without rounding. */
export function preferenceUnit(field: (typeof preferenceFields)[number], value: number) {
  return field.units?.find((unit) => value % unit.factor === 0) ?? { label: "", factor: 1 };
}

export const settingsPages = [
  {
    label: "Preferences",
    entries: [
      { title: "Notifications", path: "settings/notifications" },
      { title: "Security", path: "settings/security" },
    ],
  },
  {
    label: "Workspace",
    entries: [
      { title: "Chat defaults", path: "settings/chats" },
      { title: "Connections", path: "connections" },
      { title: "Models", path: "models" },
      { title: "MCP servers", path: "mcps" },
      { title: "Projects", path: "projects" },
    ],
  },
  { label: "Administration", entries: [{ title: "System", path: "settings/system" }] },
];
