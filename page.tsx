"use client";

import React, { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import ConfettiBurst from "@/components/ConfettiBurst";
import {
  isSoundMuted,
  setSoundMuted,
  playCelebrationSound,
  playCountdownBeep,
  playKoBellSound,
  playWeaponHitSound,
  triggerHaptic,
} from "@/lib/sound";
import {
  ArrowLeft,
  Camera,
  Image as ImageIcon,
  RotateCcw,
  Trophy,
  Timer,
  Zap,
  Sparkles,
  SlidersHorizontal,
  Volume2,
  VolumeX,
  Flame,
} from "lucide-react";

const MAX_HP = 3000;
const MIN_TAP_INTERVAL_MS = 35; // Prevent multi-finger / auto-clicker abuse
const STORAGE_RECORDS_KEY = "safetyday_boss_records";

interface Weapon {
  id: string;
  name: string;
  emoji: string;
  damage: number;
  critChance: number;
}

const WEAPONS: Weapon[] = [
  { id: "hammer", name: "ค้อนโฟม", emoji: "🔨", damage: 25, critChance: 0.18 },
  { id: "glove", name: "นวมยักษ์", emoji: "🥊", damage: 30, critChance: 0.15 },
  { id: "slipper", name: "รองเท้าแตะ", emoji: "🩴", damage: 22, critChance: 0.32 },
  { id: "bolt", name: "หมัดสายฟ้า", emoji: "⚡", damage: 34, critChance: 0.12 },
];

type BossPropId = "none" | "helmet" | "glasses" | "crown";

const BOSS_PROPS: { id: BossPropId; label: string; emoji: string }[] = [
  { id: "helmet", label: "หมวกเซฟตี้", emoji: "⛑️" },
  { id: "glasses", label: "แว่นดำ", emoji: "🕶️" },
  { id: "crown", label: "มงกุฎบอส", emoji: "👑" },
  { id: "none", label: "ไม่ใส่", emoji: "🚫" },
];

function getBossTaunt(hpPercent: number): string {
  if (hpPercent <= 0) return "สลบแป๊บ... วันนี้กลับบ้านก่อนเลย 😵";
  if (hpPercent <= 25) return "ยอมแล้วจ้าา ไม่ไล่กลับไปทำงานแล้ว!!";
  if (hpPercent <= 55) return "โอ๊ยย! เดี๋ยวหักโบนัสนะเว้ย!!";
  if (hpPercent <= 80) return "เอ๊ะ! นี่กล้าตีหัวหน้าเหรอ?!";
  return "ว่างมากเหรอ? กลับไปทำงานได้แล้ว!";
}

interface FloatingHit {
  id: number;
  x: number;
  y: number;
  damage: number;
  isCrit: boolean;
  sticker: string;
}

interface BossRecord {
  empId: string;
  name: string;
  dept: string;
  timeMs: number;
  taps: number;
  tps: number;
  date: string;
}

function BeatTheBossContent() {
  const router = useRouter();
  const [playerName, setPlayerName] = useState("");

  // Setup & Face Photo State
  const [step, setStep] = useState<"SETUP" | "COUNTDOWN" | "PLAYING" | "RESULT">("SETUP");
  const [countdownNum, setCountdownNum] = useState<number>(3);
  const [muted, setMuted] = useState(false);
  const [faceUrl, setFaceUrl] = useState<string | null>(null);
  const [faceZoom, setFaceZoom] = useState(1.15);
  const [faceX, setFaceX] = useState(0);
  const [faceY, setFaceY] = useState(0);
  const [showAdjust, setShowAdjust] = useState(false);
  const [weapon, setWeapon] = useState<Weapon>(WEAPONS[0]);
  const [bossProp, setBossProp] = useState<BossPropId>("helmet");

  // Gameplay State
  const [hp, setHp] = useState(MAX_HP);
  const [elapsedMs, setElapsedMs] = useState(0);
  const [taps, setTaps] = useState(0);
  const [combo, setCombo] = useState(0);
  const [feverUntil, setFeverUntil] = useState<number>(0);
  const [isFever, setIsFever] = useState(false);
  const [critFlashKey, setCritFlashKey] = useState(0);
  const [shakeKey, setShakeKey] = useState(0);
  const [hits, setHits] = useState<FloatingHit[]>([]);
  const [saving, setSaving] = useState(false);

  // Leaderboard State
  const [records, setRecords] = useState<BossRecord[]>([]);

  const startTimeRef = useRef<number | null>(null);
  const lastTapRef = useRef<number>(0);
  const hitIdRef = useRef<number>(0);
  const cameraInputRef = useRef<HTMLInputElement | null>(null);
  const galleryInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      setMuted(isSoundMuted());
      const savedName = localStorage.getItem("safetyday_boss_player") || localStorage.getItem("safetyday_emp_name") || "";
      if (savedName) setPlayerName(savedName);
      try {
        const raw = localStorage.getItem(STORAGE_RECORDS_KEY);
        if (raw) {
          const parsed = JSON.parse(raw) as BossRecord[];
          setRecords(parsed.sort((a, b) => a.timeMs - b.timeMs));
        }
      } catch {
        // Ignore invalid localStorage data
      }
    });
    return () => cancelAnimationFrame(frame);
  }, []);

  const toggleMute = () => {
    const next = !muted;
    setMuted(next);
    setSoundMuted(next);
  };

  // Countdown 3 -> 2 -> 1 -> FIGHT!
  useEffect(() => {
    if (step !== "COUNTDOWN") return;

    playCountdownBeep(countdownNum === 0);

    if (countdownNum <= 0) {
      const goTimer = setTimeout(() => {
        startTimeRef.current = performance.now();
        setStep("PLAYING");
      }, 420);
      return () => clearTimeout(goTimer);
    }

    const nextTimer = setTimeout(() => {
      setCountdownNum((c) => c - 1);
    }, 700);
    return () => clearTimeout(nextTimer);
  }, [step, countdownNum]);

  // Live Millisecond Timer + Fever expiration check
  useEffect(() => {
    if (step !== "PLAYING") return;

    let rafId = 0;
    const tick = () => {
      const now = performance.now();
      if (startTimeRef.current !== null) {
        setElapsedMs(now - startTimeRef.current);
      }
      setIsFever(feverUntil > now);
      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [step, feverUntil]);

  const handlePhotoChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") {
        setFaceUrl(reader.result);
        setFaceZoom(1.15);
        setFaceX(0);
        setFaceY(0);
        setShowAdjust(true);
      }
    };
    reader.readAsDataURL(file);
    e.target.value = "";
  };

  const startGame = () => {
    setHp(MAX_HP);
    setElapsedMs(0);
    setTaps(0);
    setCombo(0);
    setFeverUntil(0);
    setIsFever(false);
    setHits([]);
    setCountdownNum(3);
    startTimeRef.current = null;
    lastTapRef.current = 0;
    setStep("COUNTDOWN");
  };

  const resetToSetup = () => {
    setHp(MAX_HP);
    setElapsedMs(0);
    setTaps(0);
    setCombo(0);
    setFeverUntil(0);
    setIsFever(false);
    setHits([]);
    setFaceUrl(null);
    setShowAdjust(false);
    startTimeRef.current = null;
    lastTapRef.current = 0;
    setStep("SETUP");
  };

  const finishGame = async (finalMs: number, finalTaps: number) => {
    setStep("RESULT");
    triggerHaptic(140);
    playKoBellSound();
    setTimeout(() => playCelebrationSound(), 320);

    const displayName = playerName.trim() || "ผู้ท้าชิง";
    try {
      localStorage.setItem("safetyday_boss_player", displayName);
    } catch {
      // Ignore storage errors
    }

    const tps = finalMs > 0 ? Number((finalTaps / (finalMs / 1000)).toFixed(1)) : finalTaps;
    const newRecord: BossRecord = {
      empId: localStorage.getItem("safetyday_emp_id") || displayName,
      name: displayName,
      dept: localStorage.getItem("safetyday_emp_dept") || "-",
      timeMs: Math.round(finalMs),
      taps: finalTaps,
      tps,
      date: new Date().toLocaleTimeString("th-TH"),
    };

    const updated = [...records, newRecord]
      .sort((a, b) => a.timeMs - b.timeMs)
      .slice(0, 10);
    setRecords(updated);
    try {
      localStorage.setItem(STORAGE_RECORDS_KEY, JSON.stringify(updated));
    } catch {
      // Ignore quota errors
    }

    // Save score to Google Sheets if online (non-blocking)
    setSaving(true);
    const speedScore = Math.max(100, Math.round(3000 - finalMs / 10));
    try {
      await fetch("/api/employee", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          emp_id: newRecord.empId,
          full_name: displayName,
          department: newRecord.dept,
          station_id: "BOSS",
          score: speedScore,
          form: {
            time_sec: (finalMs / 1000).toFixed(3),
            taps: finalTaps,
            tps,
            weapon: weapon.name,
          },
        }),
      });
    } catch {
      // Non-blocking if offline
    } finally {
      setSaving(false);
    }
  };

  const handleHitBoss = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (step !== "PLAYING" || hp <= 0) return;

    const now = performance.now();
    if (now - lastTapRef.current < MIN_TAP_INTERVAL_MS) return;
    lastTapRef.current = now;

    if (startTimeRef.current === null) {
      startTimeRef.current = now;
    }

    const nextCombo = combo + 1;
    let activeFever = feverUntil > now;
    if (!activeFever && nextCombo > 0 && nextCombo % 25 === 0) {
      const nextFeverUntil = now + 4000;
      setFeverUntil(nextFeverUntil);
      activeFever = true;
    }

    const isCrit = Math.random() < weapon.critChance || nextCombo % 10 === 0;
    const baseDmg = isCrit ? weapon.damage * 2 : weapon.damage;
    const dmg = activeFever ? Math.round(baseDmg * 1.5) : baseDmg;
    const nextHp = Math.max(0, hp - dmg);
    const nextTaps = taps + 1;

    setHp(nextHp);
    setTaps(nextTaps);
    setCombo(nextCombo);
    setShakeKey((prev) => prev + 1);
    if (isCrit) {
      setCritFlashKey((prev) => prev + 1);
    }
    triggerHaptic(isCrit ? 45 : 18);
    playWeaponHitSound(weapon.id, isCrit);

    // Floating damage text near tap point
    const rect = e.currentTarget.getBoundingClientRect();
    const x = e.clientX ? e.clientX - rect.left : rect.width / 2;
    const y = e.clientY ? e.clientY - rect.top : rect.height / 2;
    const id = ++hitIdRef.current;
    const stickers = ["💥", "💢", "⭐", "💨"];
    const sticker = isCrit ? "💥" : stickers[id % stickers.length];

    setHits((prev) => [...prev.slice(-8), { id, x, y, damage: dmg, isCrit, sticker }]);
    setTimeout(() => {
      setHits((prev) => prev.filter((item) => item.id !== id));
    }, 650);

    if (nextHp <= 0) {
      const finalMs = performance.now() - (startTimeRef.current ?? now);
      setElapsedMs(finalMs);
      finishGame(finalMs, nextTaps);
    }
  };

  const hpPercent = (hp / MAX_HP) * 100;
  const isPropKnockedOff = hpPercent <= 50;
  const tauntText = getBossTaunt(hpPercent);
  const faceRednessOpacity = hp > 0 ? Math.max(0, (1 - hpPercent / 100) * 0.38) : 0;

  const renderBossAvatar = (sizeClass = "w-40 h-40", showSpeech = false) => (
    <div
      className={`relative flex flex-col items-center select-none pointer-events-none ${
        hp <= 0 ? "animate-ko-tumble" : step !== "PLAYING" ? "animate-idle-bob" : ""
      }`}
    >
      {/* Cheeky Boss Speech Bubble */}
      {showSpeech && (
        <div className="mb-3 relative bg-white text-slate-900 text-xs font-extrabold px-3.5 py-2 rounded-2xl shadow-lg border-2 border-slate-900 max-w-[230px] text-center">
          {tauntText}
          <span className="absolute -bottom-2 left-1/2 -translate-x-1/2 w-3 h-3 bg-white border-r-2 border-b-2 border-slate-900 rotate-45" />
        </div>
      )}

      {/* Chibi Head + Ears */}
      <div className="relative flex items-center justify-center z-10">
        {/* Selectable Prop (Flies off when HP <= 50%) */}
        {bossProp === "helmet" && (
          <span
            className={`absolute -top-9 left-1/2 -translate-x-1/2 text-6xl z-30 drop-shadow-md ${
              isPropKnockedOff ? "animate-prop-fly" : ""
            }`}
          >
            ⛑️
          </span>
        )}
        {bossProp === "crown" && (
          <span
            className={`absolute -top-10 left-1/2 -translate-x-1/2 text-5xl z-30 drop-shadow-md ${
              isPropKnockedOff ? "animate-prop-fly" : ""
            }`}
          >
            👑
          </span>
        )}
        {bossProp === "glasses" && (
          <span
            className={`absolute top-10 left-1/2 -translate-x-1/2 text-5xl z-30 drop-shadow-md ${
              isPropKnockedOff ? "animate-prop-fly" : ""
            }`}
          >
            🕶️
          </span>
        )}

        {/* Left & Right Ears */}
        <span className="w-6 h-8 rounded-full bg-[#f5bda0] border-2 border-[#c88c6d] -mr-3 z-0 shadow-inner" />
        <div
          className={`${sizeClass} rounded-full border-4 ${
            hp <= 0
              ? "border-slate-400 grayscale"
              : hpPercent <= 35
                ? "border-red-500"
                : "border-[#c88c6d]"
          } bg-gradient-to-b from-[#ffe4cf] to-[#f4b99b] shadow-2xl overflow-hidden relative flex items-center justify-center z-10`}
        >
          {faceUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={faceUrl}
              alt="Boss Face"
              draggable={false}
              className="w-full h-full object-cover"
              style={{
                transform: `translate(${faceX}px, ${faceY}px) scale(${faceZoom})`,
              }}
            />
          ) : (
            /* Default Chibi Boss Face (inspired by Beat the Boss) */
            <svg viewBox="0 0 160 160" className="w-full h-full">
              {/* Brown Hair */}
              <path
                d="M12 68 C12 20, 148 20, 148 68 C142 54, 132 58, 124 46 C114 54, 102 44, 92 50 C80 42, 68 52, 56 46 C46 56, 34 50, 26 58 C20 56, 15 62, 12 68 Z"
                fill="#4a3121"
              />
              {/* Angry Eyebrows */}
              <path d="M36 62 L68 74" stroke="#1e140e" strokeWidth="9" strokeLinecap="round" />
              <path d="M124 62 L92 74" stroke="#1e140e" strokeWidth="9" strokeLinecap="round" />
              {/* Eyes */}
              {hp <= 0 ? (
                <>
                  <path d="M44 82 L60 94 M60 82 L44 94" stroke="#1e140e" strokeWidth="5" strokeLinecap="round" />
                  <path d="M100 82 L116 94 M116 82 L100 94" stroke="#1e140e" strokeWidth="5" strokeLinecap="round" />
                </>
              ) : (
                <>
                  <ellipse cx="53" cy="88" rx="8" ry="10" fill="#111827" />
                  <circle cx="50" cy="84" r="2.5" fill="#ffffff" />
                  <ellipse cx="107" cy="88" rx="8" ry="10" fill="#111827" />
                  <circle cx="104" cy="84" r="2.5" fill="#ffffff" />
                </>
              )}
              {/* Mustache */}
              <path
                d="M44 116 Q80 96 116 116 Q102 124 80 118 Q58 124 44 116 Z"
                fill="#4a3121"
              />
              {/* Mouth */}
              <rect
                x="62"
                y="119"
                width="36"
                height={hpPercent <= 35 ? "14" : "10"}
                rx="5"
                fill="#ffffff"
                stroke="#7f1d1d"
                strokeWidth="2.5"
              />
            </svg>
          )}

          {/* Dynamic Redness Tint as HP drops */}
          {faceRednessOpacity > 0 && (
            <div
              className="absolute inset-0 bg-red-600 mix-blend-multiply pointer-events-none transition-opacity"
              style={{ opacity: faceRednessOpacity }}
            />
          )}

          {/* Progressive Damage Overlays on Boss */}
          {hpPercent <= 70 && hp > 0 && (
            <span className="absolute top-3 right-3 text-2xl rotate-12">🩹</span>
          )}
          {hpPercent <= 40 && hp > 0 && (
            <span className="absolute top-2 left-3 text-2xl animate-bounce">💫</span>
          )}
          {hpPercent <= 15 && hp > 0 && (
            <span className="absolute bottom-3 left-3 text-2xl animate-pulse">💦</span>
          )}
          {hp <= 0 && (
            <div className="absolute inset-0 bg-black/45 flex items-center justify-center">
              <span className="text-4xl font-black text-white tracking-widest -rotate-12 border-4 border-white px-3 py-1 rounded-xl">
                K.O.!
              </span>
            </div>
          )}
        </div>
        <span className="w-6 h-8 rounded-full bg-[#f5bda0] border-2 border-[#c88c6d] -ml-3 z-0 shadow-inner" />
      </div>

      {/* Chibi Blue Suit Body with Autoliv Logo */}
      <svg viewBox="0 0 180 120" className="w-40 h-28 -mt-4 drop-shadow-xl">
        {/* Left & Right Stubby Arms (Blue Sleeves + Hands) */}
        <path d="M40 18 L12 46 L26 60 L50 38 Z" fill="#1e3a8a" stroke="#0f172a" strokeWidth="3" strokeLinejoin="round" />
        <circle cx="18" cy="54" r="11" fill="#f7c4a7" stroke="#c88c6d" strokeWidth="2.5" />

        <path d="M140 18 L168 46 L154 60 L130 38 Z" fill="#1e3a8a" stroke="#0f172a" strokeWidth="3" strokeLinejoin="round" />
        <circle cx="162" cy="54" r="11" fill="#f7c4a7" stroke="#c88c6d" strokeWidth="2.5" />

        {/* Blue Suit Torso */}
        <rect
          x="42"
          y="10"
          width="96"
          height="74"
          rx="16"
          fill="#1d4ed8"
          stroke="#0f172a"
          strokeWidth="3.5"
        />

        {/* White Shirt V-neck + Dark Tie */}
        <polygon points="75,12 105,12 90,52" fill="#ffffff" />
        <polygon points="86,16 94,16 96,46 90,56 84,46" fill="#1e293b" />

        {/* Autoliv Logo Badge on Chest */}
        <rect x="97" y="28" width="36" height="14" rx="4" fill="#ffffff" />
        <text
          x="115"
          y="38"
          textAnchor="middle"
          fontSize="8.5"
          fontWeight="900"
          fill="#003876"
          fontFamily="sans-serif"
        >
          Autoliv
        </text>

        {/* Blue Pants & Shoes */}
        <rect x="52" y="80" width="32" height="24" rx="6" fill="#1e3a8a" stroke="#0f172a" strokeWidth="3" />
        <rect x="96" y="80" width="32" height="24" rx="6" fill="#1e3a8a" stroke="#0f172a" strokeWidth="3" />
        <rect x="48" y="100" width="38" height="12" rx="6" fill="#1e293b" />
        <rect x="94" y="100" width="38" height="12" rx="6" fill="#1e293b" />
      </svg>
    </div>
  );

  return (
    <div className="min-h-screen bg-gradient-to-b from-slate-950 via-rose-950 to-slate-950 text-white p-4 flex flex-col items-center">
      {/* Top Bar */}
      <div className="w-full max-w-md flex items-center justify-between mb-4 pt-1">
        <button
          type="button"
          onClick={() => router.push("/passport")}
          className="flex items-center gap-1 text-xs font-bold bg-white/10 hover:bg-white/20 px-3 py-2 rounded-xl transition"
        >
          <ArrowLeft className="w-4 h-4" /> Passport
        </button>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={toggleMute}
            className="p-2 rounded-xl bg-white/10 hover:bg-white/20 transition"
            title={muted ? "เปิดเสียง" : "ปิดเสียง"}
            aria-label={muted ? "เปิดเสียง" : "ปิดเสียง"}
          >
            {muted ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
          </button>
          <div className="text-right">
            <span className="text-[10px] uppercase tracking-wider text-rose-300 block">
              Speed Challenge
            </span>
            <span className="font-extrabold text-sm">Beat the Boss 💥</span>
          </div>
        </div>
      </div>

      {/* Hidden File Inputs for Face Photo */}
      <input
        ref={cameraInputRef}
        type="file"
        accept="image/*"
        capture="user"
        onChange={handlePhotoChange}
        className="hidden"
      />
      <input
        ref={galleryInputRef}
        type="file"
        accept="image/*"
        onChange={handlePhotoChange}
        className="hidden"
      />

      {/* STEP 1: SETUP */}
      {step === "SETUP" && (
        <div className="w-full max-w-md space-y-4">
          <div className="bg-white/10 backdrop-blur-md border border-white/15 rounded-3xl p-5 text-center space-y-4">
            <div>
              <span className="text-[11px] font-bold bg-rose-500/30 text-rose-200 px-3 py-1 rounded-full">
                ใครกดให้เลือดหมดไวสุดชนะ!
              </span>
              <h1 className="text-2xl font-black mt-2">ใส่หน้าบอสแล้วกดรัวๆ!</h1>
              <p className="text-xs text-slate-300 mt-1">
                ถ่ายรูปหน้าคนมาใส่บนตัวละคร หรือใช้ตัวการ์ตูนได้เลย
              </p>
            </div>

            <div className="py-2 flex justify-center">{renderBossAvatar("w-36 h-36", true)}</div>

            {/* Photo Upload Buttons */}
            <div className="grid grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={() => cameraInputRef.current?.click()}
                className="py-2.5 px-3 rounded-xl bg-blue-600 hover:bg-blue-500 font-bold text-xs flex items-center justify-center gap-1.5 transition"
              >
                <Camera className="w-4 h-4" /> ถ่ายรูปหน้า
              </button>
              <button
                type="button"
                onClick={() => galleryInputRef.current?.click()}
                className="py-2.5 px-3 rounded-xl bg-slate-800 hover:bg-slate-700 font-bold text-xs flex items-center justify-center gap-1.5 transition"
              >
                <ImageIcon className="w-4 h-4" /> เลือกจากอัลบั้ม
              </button>
            </div>

            {/* Face Position Adjuster */}
            {faceUrl && (
              <div className="bg-black/30 rounded-2xl p-3 text-left space-y-2">
                <button
                  type="button"
                  onClick={() => setShowAdjust((v) => !v)}
                  className="w-full flex items-center justify-between text-xs font-bold text-amber-300"
                >
                  <span className="flex items-center gap-1.5">
                    <SlidersHorizontal className="w-3.5 h-3.5" /> ปรับตำแหน่งและซูมใบหน้า
                  </span>
                  <span>{showAdjust ? "ซ่อน" : "ปรับ"}</span>
                </button>
                {showAdjust && (
                  <div className="space-y-2 pt-1 text-[11px] text-slate-300">
                    <label className="block">
                      ซูม ({faceZoom.toFixed(2)}x)
                      <input
                        type="range"
                        min="0.8"
                        max="2.5"
                        step="0.05"
                        value={faceZoom}
                        onChange={(e) => setFaceZoom(Number(e.target.value))}
                        className="w-full accent-amber-400"
                      />
                    </label>
                    <label className="block">
                      เลื่อนซ้าย-ขวา
                      <input
                        type="range"
                        min="-45"
                        max="45"
                        step="1"
                        value={faceX}
                        onChange={(e) => setFaceX(Number(e.target.value))}
                        className="w-full accent-amber-400"
                      />
                    </label>
                    <label className="block">
                      เลื่อนขึ้น-ลง
                      <input
                        type="range"
                        min="-45"
                        max="45"
                        step="1"
                        value={faceY}
                        onChange={(e) => setFaceY(Number(e.target.value))}
                        className="w-full accent-amber-400"
                      />
                    </label>
                  </div>
                )}
              </div>
            )}

            {/* Player Name (Optional for Leaderboard) */}
            <div className="text-left">
              <label className="block text-xs font-bold text-slate-300 mb-1.5">
                ชื่อผู้เล่น (สำหรับจัดอันดับสถิติ):
              </label>
              <input
                type="text"
                placeholder="ใส่ชื่อเล่นหรือรหัสพนักงาน (ไม่บังคับ)"
                value={playerName}
                onChange={(e) => setPlayerName(e.target.value)}
                className="w-full px-3.5 py-2.5 rounded-xl bg-black/30 border border-white/15 text-sm text-white placeholder:text-slate-400 focus:outline-none focus:border-amber-400"
              />
            </div>

            {/* Prop Selector */}
            <div className="text-left">
              <p className="text-xs font-bold text-slate-300 mb-2">
                พร็อพหัวหน้า (ตีจนหลุดได้!):
              </p>
              <div className="grid grid-cols-4 gap-2">
                {BOSS_PROPS.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => setBossProp(p.id)}
                    className={`p-2 rounded-xl border text-center transition ${
                      bossProp === p.id
                        ? "bg-blue-500/30 border-blue-400 text-white"
                        : "bg-white/5 border-white/10 text-slate-300"
                    }`}
                  >
                    <span className="text-xl block">{p.emoji}</span>
                    <span className="text-[10px] font-bold block mt-0.5">{p.label}</span>
                  </button>
                ))}
              </div>
            </div>

            {/* Weapon Selector */}
            <div className="text-left">
              <p className="text-xs font-bold text-slate-300 mb-2">เลือกอาวุธคู่ใจ:</p>
              <div className="grid grid-cols-4 gap-2">
                {WEAPONS.map((w) => (
                  <button
                    key={w.id}
                    type="button"
                    onClick={() => setWeapon(w)}
                    className={`p-2 rounded-xl border text-center transition ${
                      weapon.id === w.id
                        ? "bg-amber-500/25 border-amber-400 text-white"
                        : "bg-white/5 border-white/10 text-slate-300"
                    }`}
                  >
                    <span className="text-2xl block">{w.emoji}</span>
                    <span className="text-[10px] font-bold block mt-0.5">{w.name}</span>
                  </button>
                ))}
              </div>
            </div>

            <button
              type="button"
              onClick={startGame}
              className="w-full py-4 rounded-2xl bg-gradient-to-r from-rose-500 to-amber-500 hover:from-rose-600 hover:to-amber-600 font-black text-base shadow-xl active:scale-95 transition"
            >
              เริ่มจับเวลา! ลุยเลย 🔥
            </button>
          </div>

          {/* Local Best Records */}
          {records.length > 0 && (
            <div className="bg-white/5 border border-white/10 rounded-2xl p-4">
              <h2 className="text-xs font-extrabold text-amber-300 flex items-center gap-1.5 mb-2">
                <Trophy className="w-4 h-4" /> สถิติเร็วที่สุดในเครื่องนี้
              </h2>
              <div className="space-y-1.5">
                {records.slice(0, 5).map((r, i) => (
                  <div
                    key={`${r.empId}-${i}`}
                    className="flex items-center justify-between text-xs bg-black/25 px-3 py-2 rounded-xl"
                  >
                    <span>
                      <strong className="text-amber-400 mr-1.5">#{i + 1}</strong>
                      {r.name}
                    </span>
                    <span className="font-mono font-bold text-emerald-400">
                      {(r.timeMs / 1000).toFixed(3)} วิ
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* STEP 1.5: COUNTDOWN 3-2-1-FIGHT! */}
      {step === "COUNTDOWN" && (
        <div className="w-full max-w-md flex-1 flex flex-col items-center justify-center gap-6">
          <div className="opacity-75 scale-90">{renderBossAvatar("w-36 h-36")}</div>
          <div
            key={countdownNum}
            className="animate-stamp-in text-6xl font-black text-amber-400 drop-shadow-[0_4px_20px_rgba(251,191,36,0.7)]"
          >
            {countdownNum > 0 ? countdownNum : "FIGHT! 🔥"}
          </div>
        </div>
      )}

      {/* STEP 2: PLAYING */}
      {step === "PLAYING" && (
        <div className="w-full max-w-md flex-1 flex flex-col justify-between pb-6 relative">
          {/* Crit Flash Overlay */}
          {critFlashKey > 0 && (
            <div
              key={critFlashKey}
              className="animate-screen-flash fixed inset-0 bg-amber-300 pointer-events-none z-30"
            />
          )}

          {/* HUD: Timer & HP Bar */}
          <div
            className={`backdrop-blur-md border rounded-2xl p-4 space-y-3 transition-colors ${
              isFever
                ? "bg-amber-500/25 border-amber-400 shadow-[0_0_25px_rgba(251,191,36,0.45)]"
                : "bg-white/10 border-white/15"
            }`}
          >
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-1.5 text-amber-300 font-mono font-black text-xl">
                <Timer className="w-5 h-5" />
                {(elapsedMs / 1000).toFixed(3)} วิ
              </div>
              <div className="flex items-center gap-1.5">
                {isFever && (
                  <span className="text-[11px] font-black bg-amber-400 text-slate-950 px-2 py-0.5 rounded-full flex items-center gap-0.5 animate-pulse">
                    <Flame className="w-3 h-3" /> FEVER x1.5
                  </span>
                )}
                <div className="text-xs font-bold bg-black/30 px-2.5 py-1 rounded-full flex items-center gap-1">
                  <Zap className="w-3.5 h-3.5 text-yellow-400" />
                  {taps} ครั้ง
                </div>
              </div>
            </div>

            <div>
              <div className="flex justify-between text-xs font-bold mb-1">
                <span>HP บอส</span>
                <span>
                  {hp} / {MAX_HP}
                </span>
              </div>
              <div className="w-full h-4 bg-black/40 rounded-full overflow-hidden border border-white/15">
                <div
                  className={`h-full transition-all duration-75 ${
                    hpPercent <= 15
                      ? "bg-red-500 animate-pulse"
                      : "bg-gradient-to-r from-red-500 via-orange-500 to-amber-400"
                  }`}
                  style={{ width: `${hpPercent}%` }}
                />
              </div>
            </div>
          </div>

          {/* Tap Target Area */}
          <div className="flex-1 flex items-center justify-center my-4">
            <button
              type="button"
              onPointerDown={handleHitBoss}
              className={`relative w-full max-w-xs aspect-square rounded-3xl border-2 border-dashed flex items-center justify-center active:scale-95 transition-transform touch-manipulation select-none ${
                isFever
                  ? "bg-amber-500/15 border-amber-400 shadow-[0_0_35px_rgba(251,191,36,0.35)]"
                  : hpPercent <= 15
                    ? "bg-red-500/15 border-red-400/70"
                    : "bg-white/5 border-white/20"
              }`}
            >
              <div
                key={shakeKey}
                className={shakeKey > 0 ? "animate-boss-squash" : ""}
              >
                {renderBossAvatar("w-40 h-40", true)}
              </div>

              {/* Floating Weapon Swing + Damage Numbers */}
              {hits.map((h) => (
                <React.Fragment key={h.id}>
                  <span
                    className="animate-weapon-swing absolute pointer-events-none text-4xl z-20"
                    style={{ left: h.x, top: h.y }}
                  >
                    {weapon.emoji}
                  </span>
                  <div
                    className="animate-float-dmg absolute pointer-events-none font-black whitespace-nowrap z-20"
                    style={{ left: h.x, top: h.y }}
                  >
                    <span
                      className={`block text-center ${
                        h.isCrit ? "text-amber-300 text-2xl drop-shadow" : "text-white text-lg"
                      }`}
                    >
                      {h.sticker} {h.isCrit ? `CRIT -${h.damage}!` : `-${h.damage}`}
                    </span>
                  </div>
                </React.Fragment>
              ))}
            </button>
          </div>

          <p className="text-center text-xs text-rose-200 font-bold animate-pulse">
            {weapon.emoji} แตะตัวบอสรัวๆ ให้ HP หมดไวที่สุด! (กดครบ 25 ทีติด FEVER 🔥)
          </p>
        </div>
      )}

      {/* STEP 3: RESULT */}
      {step === "RESULT" && (
        <div className="w-full max-w-md space-y-4">
          <ConfettiBurst active={true} />

          <div className="bg-white text-slate-900 rounded-3xl p-6 shadow-2xl text-center space-y-4">
            <div className="w-16 h-16 bg-amber-100 text-amber-500 rounded-2xl flex items-center justify-center mx-auto">
              <Sparkles className="w-9 h-9" />
            </div>

            <div>
              <span className="text-xs font-extrabold uppercase tracking-wider text-rose-600 bg-rose-50 px-3 py-1 rounded-full">
                น็อกเอาท์สำเร็จ!
              </span>
              <h2 className="text-4xl font-black text-slate-900 mt-2 font-mono">
                {(elapsedMs / 1000).toFixed(3)} วิ
              </h2>
              <p className="text-xs text-slate-500 mt-1">
                กดไปทั้งหมด {taps} ครั้ง (เฉลี่ย{" "}
                {elapsedMs > 0 ? (taps / (elapsedMs / 1000)).toFixed(1) : taps} ครั้ง/วินาที)
              </p>
            </div>

            <div className="bg-slate-50 border border-slate-200 rounded-2xl p-3 text-left">
              <h3 className="text-xs font-extrabold text-slate-700 flex items-center gap-1.5 mb-2">
                <Trophy className="w-4 h-4 text-amber-500" /> ตารางสถิติเทียบเวลา (Top 5)
              </h3>
              <div className="space-y-1.5">
                {records.slice(0, 5).map((r, i) => (
                  <div
                    key={`${r.empId}-${i}`}
                    className="flex items-center justify-between text-xs bg-white px-3 py-2 rounded-xl border border-slate-100"
                  >
                    <span className="font-bold text-slate-800">
                      <span className="text-amber-600 mr-1.5">#{i + 1}</span>
                      {r.name}
                    </span>
                    <span className="font-mono font-black text-emerald-600">
                      {(r.timeMs / 1000).toFixed(3)} วิ
                    </span>
                  </div>
                ))}
              </div>
            </div>

            {saving && <p className="text-[11px] text-slate-400">กำลังบันทึกสถิติเข้าระบบ...</p>}

            <div className="grid grid-cols-2 gap-2.5 pt-1">
              <button
                type="button"
                onClick={resetToSetup}
                className="py-3.5 rounded-xl font-bold text-sm bg-rose-600 hover:bg-rose-700 text-white flex items-center justify-center gap-1.5"
              >
                <RotateCcw className="w-4 h-4" /> เล่นใหม่ / เลือกรูป
              </button>
              <button
                type="button"
                onClick={() => router.push("/passport")}
                className="py-3.5 rounded-xl font-bold text-sm bg-slate-900 hover:bg-slate-800 text-white"
              >
                กลับ Passport
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export default function BossGamePage() {
  return <BeatTheBossContent />;
}
