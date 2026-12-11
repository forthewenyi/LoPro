import { supabasePublicConfig } from "./supabase-public-config.js";

const officialSources = [
  {
    label: "Property search",
    purpose: "Confirm the property ID, tax year and appraisal record.",
    url: "https://traviscad.org/propertysearch",
  },
  {
    label: "Homestead exemptions",
    purpose: "Check eligibility and find the district's application.",
    url: "https://traviscad.org/homesteadexemptions",
  },
  {
    label: "Protest process",
    purpose: "Review filing instructions and evidence requirements.",
    url: "https://traviscad.org/protests",
  },
  {
    label: "Tax statements",
    purpose: "Look up your tax bill and the amounts due to each taxing unit.",
    url: "https://tax-office.traviscountytx.gov/properties/taxes/account-search",
  },
  {
    label: "Appraisal data",
    purpose: "Find appraisal rolls and property reports for a specific tax year.",
    url: "https://traviscad.org/publicinformation",
  },
];

const officialHosts = new Set([
  "traviscad.org",
  "tax-office.traviscountytx.gov",
  "gis.traviscountytx.gov",
  "comptroller.texas.gov",
]);

function validSource(row) {
  if (!row || typeof row.label !== "string" || !row.label.trim() ||
      typeof row.purpose !== "string" || !row.purpose.trim()) return false;
  try {
    const url = new URL(row.url);
    return url.protocol === "https:" && officialHosts.has(url.hostname) &&
      !url.port && !url.username && !url.password;
  } catch {
    return false;
  }
}

export async function loadSources(config = supabasePublicConfig) {
  if (!config.projectUrl || !config.publishableKey?.startsWith("sb_publishable_")) {
    return officialSources;
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 3000);
  try {
    const url = new URL(config.projectUrl);
    if (url.protocol !== "https:" || !url.hostname.endsWith(".supabase.co") ||
        url.username || url.password || url.port) return officialSources;
    const endpoint = new URL("/rest/v1/sources", url.origin);
    endpoint.searchParams.set("select", "label,purpose,url");
    endpoint.searchParams.set("order", "sort_order.asc");
    endpoint.searchParams.set("limit", "30");
    const response = await fetch(endpoint, {
      headers: { apikey: config.publishableKey, Accept: "application/json" },
      credentials: "omit",
      referrerPolicy: "no-referrer",
      signal: controller.signal,
    });
    if (!response.ok) return officialSources;
    const rows = await response.json();
    const valid = Array.isArray(rows) ? rows.filter(validSource) : [];
    return valid.length ? valid : officialSources;
  } catch {
    return officialSources;
  } finally {
    clearTimeout(timeout);
  }
}
