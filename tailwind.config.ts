import type { Config } from "tailwindcss";

const config: Config = {
  // PS-11 P-02 declared fix: components/ was missing, so classes
  // used only in components were generated only if they also
  // appeared under app/ or lib/. Logical-property classes for RTL
  // (ms/me/ps/pe/text-start) live in components, so the scan must
  // cover them.
  content: [
    "./app/**/*.{js,ts,jsx,tsx,mdx}",
    "./components/**/*.{js,ts,jsx,tsx}",
    "./lib/**/*.{js,ts,jsx,tsx}",
  ],
  theme: {
    extend: {},
  },
  plugins: [],
};

export default config;
