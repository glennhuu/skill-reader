import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

export function splitLines(content: string) {
  return content.split(/\r\n|\r|\n/);
}

export function cleanText(value: string, limit: number) {
  const clean = value.slice(0, 4096).normalize("NFKC")
    .replace(/[\p{Cc}\p{Cf}]/gu, " ")
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/(?:[a-z][a-z\d+.-]*:\/\/|mailto:|javascript:|data:|\/\/|www\.)[^\s<>"'`]+/gi, " ")
    .replace(/\b[\w.+%-]+@[\w.-]+\.[a-z]{2,}\b/gi, " ")
    .replace(/\b(?:[a-z\d](?:[a-z\d-]*[a-z\d])?\.)+[a-z]{2,}(?:\/[^\s<>"'`]*)?/gi,
      (match) => /^(?:[\w-]+\.)?(?:skill\.md|[\w-]+\.(?:md|py|json|yaml|yml|ts|js))$/i.test(match) ? match : " ")
    .replace(/<[^>]*>/g, " ")
    .replace(/\s+/g, " ")
    .replace(/(\p{L}+)(?: +\1\b){2,}/giu, "$1")
    .replace(/([\p{Script=Han}]{2,8}?)\1{2,}/gu, "$1")
    .replace(/([^\s\p{P}])\1{3,}/gu, "$1")
    .trim();
  const characters = Array.from(clean);
  return characters.length <= limit ? clean : characters.slice(0, limit - 1).join("").trimEnd() + "…";
}
