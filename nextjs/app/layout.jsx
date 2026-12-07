import "./globals.css";

export const metadata = {
  title: { default: "DMX Studies", template: "%s · DMX Studies" },
  description: "DMX lighting studies: drive LED pars from the browser through a USB-DMX cable.",
  robots: { index: false, follow: false },
};

export const viewport = { colorScheme: "dark", themeColor: "#0d0d0c" };

export default function RootLayout({ children }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
