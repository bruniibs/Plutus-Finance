import React from "react";
import {
  LuBriefcase, LuHandCoins, LuLaptop, LuTrendingUp, LuRotateCcw, LuPlus, LuUtensils, LuHouse, LuBus,
  LuHeartPulse, LuBookOpen, LuGraduationCap, LuGamepad2, LuShoppingBag, LuRepeat, LuCpu, LuSparkles,
  LuDumbbell, LuPawPrint, LuReceipt, LuEllipsis, LuLandmark, LuWallet, LuShield, LuCreditCard, LuPiggyBank,
  LuCoins, LuTag, LuMusic, LuCar, LuPlane, LuGift, LuCoffee, LuShirt, LuStar, LuFlag,
} from "react-icons/lu";

/** Ícones escolhíveis para categorias e contas (guardados por nome no estado). */
export const ICONS: Record<string, React.ComponentType<{ size?: number | string }>> = {
  briefcase: LuBriefcase, "hand-coins": LuHandCoins, laptop: LuLaptop, "trending-up": LuTrendingUp,
  "rotate-ccw": LuRotateCcw, plus: LuPlus, utensils: LuUtensils, home: LuHouse, bus: LuBus,
  "heart-pulse": LuHeartPulse, "book-open": LuBookOpen, "graduation-cap": LuGraduationCap, gamepad: LuGamepad2,
  "shopping-bag": LuShoppingBag, repeat: LuRepeat, cpu: LuCpu, sparkles: LuSparkles, dumbbell: LuDumbbell,
  paw: LuPawPrint, receipt: LuReceipt, more: LuEllipsis, landmark: LuLandmark, wallet: LuWallet,
  shield: LuShield, card: LuCreditCard, piggy: LuPiggyBank, coins: LuCoins, tag: LuTag, music: LuMusic,
  car: LuCar, plane: LuPlane, gift: LuGift, coffee: LuCoffee, shirt: LuShirt, star: LuStar, flag: LuFlag,
};

export function Icon({ name, size = 18 }: { name: string; size?: number }) {
  const C = ICONS[name] ?? LuTag;
  return <C size={size} />;
}

/** Bolinha colorida com ícone — identidade visual de categorias e contas. */
export function IconDot({ name, color, size = 36 }: { name: string; color: string; size?: number }) {
  return (
    <span className="idot" style={{ width: size, height: size, ["--c" as string]: color }}>
      <Icon name={name} size={Math.round(size * 0.48)} />
    </span>
  );
}
