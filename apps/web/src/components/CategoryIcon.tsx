import {
  Armchair,
  Bike,
  BookOpen,
  Camera,
  Car,
  Cpu,
  Hammer,
  Headphones,
  Home,
  Key,
  Lamp,
  Laptop,
  Music,
  Package,
  Refrigerator,
  Shield,
  Shirt,
  Smartphone,
  Tv,
  Wrench,
  type LucideIcon,
} from "lucide-react";

const ICON_MAP: Record<string, LucideIcon> = {
  tv: Tv,
  car: Car,
  bike: Bike,
  refrigerator: Refrigerator,
  wrench: Wrench,
  camera: Camera,
  armchair: Armchair,
  package: Package,
  cpu: Cpu,
  smartphone: Smartphone,
  laptop: Laptop,
  headphones: Headphones,
  home: Home,
  hammer: Hammer,
  lamp: Lamp,
  shirt: Shirt,
  key: Key,
  shield: Shield,
  music: Music,
  book: BookOpen,
};

export const CATEGORY_ICON_OPTIONS: Array<{ value: string; label: string }> = [
  { value: "tv", label: "Televize / Elektronika" },
  { value: "car", label: "Auto / Moto" },
  { value: "bike", label: "Kolo / Sport" },
  { value: "refrigerator", label: "Spotřebiče" },
  { value: "wrench", label: "Nářadí" },
  { value: "camera", label: "Foto" },
  { value: "armchair", label: "Nábytek" },
  { value: "package", label: "Balík / Ostatní" },
  { value: "cpu", label: "Chytrá domácnost" },
  { value: "laptop", label: "Počítač" },
  { value: "smartphone", label: "Telefon" },
  { value: "headphones", label: "Audio / Sluchátka" },
  { value: "home", label: "Domov" },
  { value: "hammer", label: "Dílna" },
  { value: "lamp", label: "Osvětlení" },
  { value: "shirt", label: "Oblečení" },
  { value: "key", label: "Klíče / Zabezpečení" },
  { value: "shield", label: "Doklady / Pojištění" },
  { value: "music", label: "Hudba" },
  { value: "book", label: "Knihy" },
];

export function CategoryIcon({
  name,
  className = "h-4 w-4",
}: {
  name?: string | null;
  className?: string;
}) {
  const IconComponent = (name && ICON_MAP[name.toLowerCase()]) || Package;
  return <IconComponent className={className} />;
}
