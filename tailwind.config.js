/** @type {import('tailwindcss').Config} */
module.exports = {
  content: [
    "./index.html",
    "./assets/js/**/*.js",
  ],
  theme: {
    extend: {
      colors: {
        fieldwise: {
          forest: "#123D2A",
          emerald: "#16A36A",
          mint: "#E9F7EF",
          sky: "#DCEEFF",
          cream: "#F8F9F3",
          ink: "#172B23",
        },
      },
      fontFamily: {
        sans: ["DM Sans", "ui-sans-serif", "system-ui", "sans-serif"],
        display: ["Manrope", "DM Sans", "ui-sans-serif", "system-ui", "sans-serif"],
      },
    },
  },
  plugins: [],
};
