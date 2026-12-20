// The green loading circle. Decorative: the text next to it says what is loading
export default function Spinner({ size = "md" }: { size?: "sm" | "md" }) {
  return (
    <span
      className={`${size === "sm" ? "w-4 h-4" : "w-5 h-5"} rounded-full border-2 border-green-600 border-t-transparent animate-spin`}
      aria-hidden="true"
    />
  );
}
