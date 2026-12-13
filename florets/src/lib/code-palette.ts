// Keep the ANSI names shared by terminal emulators and highlighted transcripts.
export function codePalette(mode: "light" | "dark") {
  const dark = mode === "dark";
  return {
    foreground: dark ? "#e5e5e5" : "#252525",
    background: dark ? "#111111" : "#ffffff",
    selection: dark ? "#454545" : "#dce6f0",
    ansi: {
      black: "#242424",
      red: dark ? "#f29386" : "#ac382c",
      green: dark ? "#8bcea3" : "#26734d",
      yellow: dark ? "#efbc83" : "#925615",
      blue: dark ? "#92b9f3" : "#315fab",
      magenta: dark ? "#c7a4e8" : "#854995",
      cyan: dark ? "#7acbc6" : "#096e72",
      white: "#dedede",
      brightBlack: dark ? "#969696" : "#707070",
      brightRed: dark ? "#ffafa1" : "#c03532",
      brightGreen: dark ? "#a8e8bc" : "#117646",
      brightYellow: dark ? "#ffda9e" : "#855c00",
      brightBlue: dark ? "#b6d4ff" : "#245cc6",
      brightMagenta: dark ? "#e0baff" : "#974199",
      brightCyan: dark ? "#9de7e0" : "#007578",
      brightWhite: "#ffffff",
    },
  };
}
