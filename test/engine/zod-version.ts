import { zodChecks } from "./zod.ts";

export function readCheck(name: keyof typeof zodChecks) {
  try {
    return JSON.stringify(zodChecks[name]());
  } catch (error) {
    return (error as Error).name;
  }
}
