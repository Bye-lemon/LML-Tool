import config from "./eslint.config.js";
import reactHooks from "eslint-plugin-react-hooks";

// An adoption audit for modules not yet in the production compilation scope.
export default [...config, { files: ["src/**/*.{ts,tsx}"], rules: reactHooks.configs.flat.recommended.rules }];
