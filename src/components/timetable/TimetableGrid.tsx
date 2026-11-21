import React, { useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import {
  MapPin,
  User,
  Plus,
  Pencil,
  Trash2,
  Minus,
  UtensilsCrossed,
  Lock,
} from 'lucide-react';
import { TimetableSlot } from '../../types';
import {
  TimetableDay,
  TIMETABLE_DAYS,
  PASTEL_PALETTES,
  CLASS_DAY_START_MIN,
  CLASS_DAY_END_MIN,
  CLASS_GRID_BANDS,
  parseTimeToMinutes,
  parseSingleTimeString,
  LUNCH_BREAK_START_MIN,
  LUNCH_BREAK_END_MIN,
  LUNCH_BREAK_LABEL,
} from './TimetableTypes';

interface TimetableGridProps {
  slots: TimetableSlot[];
  onSlotClick: (slot: TimetableSlot) => void;
  onSlotEdit: (slot: TimetableSlot) => void;
  onSlotDelete: (id: string) => void;
  onSlotResize: (id: string, newDuration: number) => void;
  onSlotMove: (id: string, newDay: TimetableDay, newStartTimeMinutes: number) => void;
  onAddAtSlot: (day: TimetableDay, timeStr: string) => void;
  canEdit: boolean;
  categoryFilter: string | null;
  batchFilter: string;
}

export const TimetableGrid: React.FC<TimetableGridProps> = ({
  slots,
  onSlotClick,
  onSlotEdit,
  onSlotDelete,
  onSlotResize,
  onSlotMove,
  onAddAtSlot,
  canEdit,
  categoryFilter,
  batchFilter,
}) => {
  // Exact linear vertical scaling for 09:15 AM to 04:45 PM (450 minutes)
  const PX_PER_MIN = 1.9;
  const totalDayMinutes = CLASS_DAY_END_MIN - CLASS_DAY_START_MIN; // 450 mins
  const totalGridHeightPx = Math.round(totalDayMinutes * PX_PER_MIN);

  // Drag and drop state
  const [draggedSlotId, setDraggedSlotId] = useState<string | null>(null);
  const [dragOverTarget, setDragOverTarget] = useState<{ day: TimetableDay; bandId: string } | null>(
    null
  );

  // Active filter
  const filteredSlots = slots.filter((slot) => {
    if (categoryFilter && slot.type !== categoryFilter) return false;
    if (batchFilter !== 'ALL' && slot.batch && slot.batch !== 'All Batches' && slot.batch !== batchFilter) {
      return false;
    }
    return true;
  });

  const getSlotPosition = (slot: TimetableSlot) => {
    let startMin = CLASS_DAY_START_MIN;
    let endMin = CLASS_DAY_START_MIN + 90;

    if (slot.startTime) {
      startMin = parseSingleTimeString(slot.startTime);
    } else if (slot.time) {
      const parsed = parseTimeToMinutes(slot.time);
      startMin = parsed.start;
      endMin = parsed.end;
    }

    const duration = slot.durationMinutes || (endMin - startMin > 0 ? endMin - startMin : 90);

    // Clamp visual rendering cleanly inside 09:15 AM – 04:45 PM
    const clampedStart = Math.max(CLASS_DAY_START_MIN, Math.min(CLASS_DAY_END_MIN - 30, startMin));
    const clampedEnd = Math.min(CLASS_DAY_END_MIN, clampedStart + duration);
    const visibleDuration = Math.max(30, clampedEnd - clampedStart);

    const topPx = (clampedStart - CLASS_DAY_START_MIN) * PX_PER_MIN;
    const heightPx = Math.max(48, visibleDuration * PX_PER_MIN - 6);

    return { topPx, heightPx, duration, startMin };
  };

  // Group slots by Day
  const slotsByDay: Record<TimetableDay, TimetableSlot[]> = {
    Monday: [],
    Tuesday: [],
    Wednesday: [],
    Thursday: [],
    Friday: [],
  };

  filteredSlots.forEach((slot) => {
    const dayName = slot.day as TimetableDay;
    if (slotsByDay[dayName]) {
      slotsByDay[dayName].push(slot);
    }
  });

  // Single Lunch Break bar position spanning across all 5 days
  const lunchTopPx = (LUNCH_BREAK_START_MIN - CLASS_DAY_START_MIN) * PX_PER_MIN;
  const lunchHeightPx = (LUNCH_BREAK_END_MIN - LUNCH_BREAK_START_MIN) * PX_PER_MIN - 6;

  return (
    <div className="relative bg-white dark:bg-[#2b2b2b] rounded-3xl border border-slate-200/90 dark:border-[#525252] shadow-sm overflow-hidden flex flex-col">
      {/* Scrollable Container with sticky header & sticky time column */}
      <div className="overflow-x-auto scrollbar-thin scrollbar-thumb-slate-300 dark:scrollbar-thumb-slate-600 relative z-10">
        <div className="min-w-[860px] relative">
          {/* =====================================================================
              COLUMN HEADERS: TIME + MONDAY TO FRIDAY (09:15 AM – 04:45 PM)
              ===================================================================== */}
          <div className="grid grid-cols-[84px_1fr] sm:grid-cols-[94px_1fr] border-b border-slate-200 dark:border-[#404040] bg-slate-50/90 dark:bg-[#333333] sticky top-0 z-30 backdrop-blur-xs">
            {/* Top-left corner */}
            <div className="p-3 text-center border-r border-slate-200 dark:border-[#404040] flex flex-col items-center justify-center">
              <span className="text-[11px] font-black uppercase tracking-wider text-slate-500 dark:text-slate-400">
                TIME
              </span>
              <span className="text-[9px] font-mono font-bold text-slate-400 dark:text-slate-400 mt-0.5">
                9:15–4:45
              </span>
            </div>

            {/* 5 Day Header Columns */}
            <div className="grid grid-cols-5">
              {TIMETABLE_DAYS.map((day) => {
                const dayCount = slotsByDay[day]?.length || 0;
                const isToday =
                  new Date().toLocaleDateString('en-US', { weekday: 'long' }) === day;

                return (
                  <div
                    key={day}
                    className={`p-3 text-center border-r last:border-r-0 border-slate-200 dark:border-[#404040] ${
                      isToday ? 'bg-brand/5 dark:bg-brand/10' : ''
                    }`}
                  >
                    <div className="flex items-center justify-center gap-1.5">
                      <span className="text-xs sm:text-sm font-extrabold uppercase tracking-wider text-slate-900 dark:text-white">
                        {day}
                      </span>
                      {isToday && (
                        <span className="w-2 h-2 rounded-full bg-brand" title="Today" />
                      )}
                    </div>
                    <span className="text-[10px] text-slate-400 dark:text-slate-500 font-semibold block mt-0.5">
                      {dayCount} {dayCount === 1 ? 'Class' : 'Classes'}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>

          {/* =====================================================================
              MAIN TIMETABLE GRID CANVAS (09:15 AM – 04:45 PM + SINGLE FULL-WIDTH LUNCH BAR)
              ===================================================================== */}
          <div className="grid grid-cols-[84px_1fr] sm:grid-cols-[94px_1fr] relative">
            {/* TIME COLUMN (LEFT) */}
            <div
              className="border-r border-slate-200 dark:border-[#404040] bg-slate-50/50 dark:bg-[#2f2f2f] select-none relative"
              style={{ height: `${totalGridHeightPx}px` }}
            >
              {CLASS_GRID_BANDS.map((band, index) => {
                const bandHeightPx = band.durationMin * PX_PER_MIN;
                const isLastBand = index === CLASS_GRID_BANDS.length - 1;

                return (
                  <div
                    key={band.id}
                    style={{ height: `${bandHeightPx}px` }}
                    className={`px-2 text-right text-[11px] font-mono font-bold border-b border-slate-100 dark:border-[#383838] flex flex-col items-end justify-between py-1 ${
                      band.isLunch
                        ? 'bg-amber-50/90 dark:bg-amber-950/30 text-amber-800 dark:text-amber-300'
                        : 'text-slate-500 dark:text-slate-400'
                    }`}
                  >
                    <span>{band.label.replace(':00', '')}</span>
                    {band.isLunch && (
                      <span className="text-[9px] font-sans font-extrabold uppercase tracking-wider text-amber-700 dark:text-amber-300">
                        Lunch
                      </span>
                    )}
                    {isLastBand && (
                      <span className="text-[10px] font-mono font-extrabold text-slate-600 dark:text-slate-300">
                        4:45 PM
                      </span>
                    )}
                  </div>
                );
              })}
            </div>

            {/* 5 DAY COLUMNS WRAPPER + SINGLE CONTINUOUS LUNCH BAR ACROSS ALL DAYS */}
            <div
              className="grid grid-cols-5 relative"
              style={{ height: `${totalGridHeightPx}px` }}
            >
              {/* SINGLE FULL-WIDTH LUNCH BREAK BAR SPANNING MONDAY THROUGH FRIDAY */}
              <div
                style={{
                  top: `${lunchTopPx + 3}px`,
                  height: `${lunchHeightPx}px`,
                }}
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => {
                  e.preventDefault();
                  if (draggedSlotId) {
                    onSlotMove(draggedSlotId, 'Monday', LUNCH_BREAK_START_MIN);
                  }
                  setDraggedSlotId(null);
                  setDragOverTarget(null);
                }}
                title="Daily Mandatory Lunch Break (01:00 PM - 02:00 PM) — Lectures cannot be assigned in this slot"
                className="absolute left-1.5 right-1.5 rounded-2xl border-2 border-dashed border-amber-400/90 dark:border-amber-500/60 bg-amber-100/95 dark:bg-amber-950/85 text-amber-950 dark:text-amber-100 px-4 py-2 flex items-center justify-center gap-3 sm:gap-5 flex-wrap select-none cursor-not-allowed z-20 shadow-xs"
              >
                <div className="flex items-center gap-2">
                  <div className="w-8 h-8 rounded-xl bg-amber-200/90 dark:bg-amber-900/70 text-amber-800 dark:text-amber-200 flex items-center justify-center shrink-0">
                    <UtensilsCrossed className="w-4 h-4" />
                  </div>
                  <div className="text-left">
                    <p className="text-xs sm:text-sm font-black uppercase tracking-wider text-amber-950 dark:text-amber-100 leading-tight">
                      Lunch Break
                    </p>
                    <p className="text-[11px] font-mono font-extrabold text-amber-800 dark:text-amber-200">
                      {LUNCH_BREAK_LABEL}
                    </p>
                  </div>
                </div>

                <span className="inline-flex items-center gap-1.5 text-[11px] font-extrabold px-3 py-1 rounded-full bg-amber-200/85 dark:bg-amber-900/80 text-amber-950 dark:text-amber-100 border border-amber-400/50 dark:border-amber-600/40">
                  <Lock className="w-3 h-3 shrink-0" />
                  <span>All Days &bull; No Lectures Allowed</span>
                </span>
              </div>

              {/* 5 DAY COLUMNS (MONDAY TO FRIDAY) */}
              {TIMETABLE_DAYS.map((day) => {
                const daySlots = slotsByDay[day] || [];

                return (
                  <div
                    key={day}
                    className="border-r last:border-r-0 border-slate-200 dark:border-[#404040] relative"
                    style={{ height: `${totalGridHeightPx}px` }}
                  >
                    {/* Empty Slot Band Dividers & Click-to-Add Targets */}
                    {CLASS_GRID_BANDS.map((band) => {
                      const bandHeightPx = band.durationMin * PX_PER_MIN;
                      const isDragTarget =
                        !band.isLunch &&
                        dragOverTarget?.day === day &&
                        dragOverTarget?.bandId === band.id;

                      return (
                        <div
                          key={band.id}
                          style={{ height: `${bandHeightPx}px` }}
                          onDragOver={(e) => {
                            if (band.isLunch) return;
                            e.preventDefault();
                            if (
                              dragOverTarget?.day !== day ||
                              dragOverTarget?.bandId !== band.id
                            ) {
                              setDragOverTarget({ day, bandId: band.id });
                            }
                          }}
                          onDragLeave={() => {
                            if (
                              dragOverTarget?.day === day &&
                              dragOverTarget?.bandId === band.id
                            ) {
                              setDragOverTarget(null);
                            }
                          }}
                          onDrop={(e) => {
                            e.preventDefault();
                            if (!band.isLunch && draggedSlotId) {
                              onSlotMove(draggedSlotId, day, band.startMin);
                            }
                            setDraggedSlotId(null);
                            setDragOverTarget(null);
                          }}
                          onClick={() => {
                            if (canEdit && !band.isLunch) {
                              onAddAtSlot(day, band.label);
                            }
                          }}
                          className={`group/cell border-b border-slate-100 dark:border-[#383838] transition-colors relative ${
                            band.isLunch
                              ? 'bg-amber-50/35 dark:bg-amber-950/15 cursor-not-allowed'
                              : isDragTarget
                              ? 'bg-brand/20 ring-2 ring-brand ring-inset cursor-pointer'
                              : canEdit
                              ? 'hover:bg-slate-50/80 dark:hover:bg-[#333333] cursor-pointer'
                              : ''
                          }`}
                        >
                          {/* Hover Plus Icon affordance (strictly disabled on Lunch Break band) */}
                          {canEdit && !band.isLunch && (
                            <div className="absolute inset-0 flex items-center justify-center opacity-0 group-hover/cell:opacity-100 transition-opacity pointer-events-none">
                              <span className="w-6 h-6 rounded-full bg-slate-200/90 dark:bg-[#4a4a4a] text-slate-700 dark:text-slate-200 flex items-center justify-center shadow-xs">
                                <Plus className="w-3.5 h-3.5" />
                              </span>
                            </div>
                          )}
                        </div>
                      );
                    })}

                    {/* ABSOLUTE SCHEDULE BLOCKS WITH SOFT PASTEL PALETTE */}
                    <AnimatePresence>
                      {daySlots.map((slot) => {
                        const { topPx, heightPx, duration } = getSlotPosition(slot);
                        const pal =
                          PASTEL_PALETTES[slot.colorTheme || 'pastel-blue'] ||
                          PASTEL_PALETTES['pastel-blue'];
                        const isBeingDragged = draggedSlotId === slot.id;

                        return (
                          <motion.div
                            layout
                            key={slot.id}
                            initial={{ opacity: 0, scale: 0.94 }}
                            animate={{ opacity: 1, scale: 1 }}
                            exit={{ opacity: 0, scale: 0.94 }}
                            transition={{ duration: 0.16 }}
                            draggable={canEdit}
                            onDragStart={(e) => {
                              try {
                                e.dataTransfer.setData('text/plain', slot.id);
                              } catch {}
                              setDraggedSlotId(slot.id);
                            }}
                            onDragEnd={() => {
                              setDraggedSlotId(null);
                              setDragOverTarget(null);
                            }}
                            data-timetable-card="true"
                            data-attendance-card="true"
                            style={{
                              top: `${topPx + 3}px`,
                              height: `${heightPx}px`,
                              '--card-dark-color': pal.darkMatchingColor,
                              backgroundColor: pal.previewColor,
                              color: pal.darkMatchingColor,
                              borderColor: `${pal.darkMatchingColor}35`,
                            } as React.CSSProperties}
                            className={`timetable-card absolute left-1 right-1 rounded-2xl border transition-all duration-150 p-2 sm:p-2.5 flex flex-col justify-between overflow-hidden shadow-2xs hover:shadow-md cursor-pointer group select-none z-10 ${
                              pal.borderLight
                            } ${pal.borderDark} ${
                              isBeingDragged ? 'opacity-40 scale-95 ring-2 ring-slate-800' : ''
                            }`}
                            onClick={(e) => {
                              e.stopPropagation();
                              onSlotClick(slot);
                            }}
                          >
                            {/* Top Row: Course Code, Type Badge & Class */}
                            <div className="flex items-start justify-between gap-1">
                              <div className="flex items-center gap-1.5 flex-wrap">
                                <span
                                  className="text-[10px] font-mono font-black px-2 py-0.5 rounded-md"
                                  style={{ backgroundColor: `${pal.darkMatchingColor}18`, color: pal.darkMatchingColor }}
                                >
                                  {slot.courseCode}
                                </span>
                                <span
                                  className="text-[9px] font-extrabold uppercase tracking-wider px-1.5 py-0.5 rounded"
                                  style={{ backgroundColor: `${pal.darkMatchingColor}12`, color: pal.darkMatchingColor }}
                                >
                                  {slot.type}
                                </span>
                                {slot.batch && (
                                  <span
                                    className="text-[10px] sm:text-xs font-black tracking-tight"
                                    style={{ color: pal.darkMatchingColor }}
                                  >
                                    Class: {slot.batch}
                                  </span>
                                )}
                              </div>

                              {/* Duration Badge */}
                              <span
                                className="text-[9px] font-mono font-black px-1.5 py-0.5 rounded"
                                style={{ backgroundColor: `${pal.darkMatchingColor}18`, color: pal.darkMatchingColor }}
                              >
                                {duration}m
                              </span>
                            </div>

                            {/* Center: Course Title */}
                            <div className="my-auto py-1">
                              <h4
                                className="text-[13px] sm:text-sm font-black tracking-tight leading-snug line-clamp-2"
                                style={{ color: pal.darkMatchingColor }}
                              >
                                {slot.courseTitle}
                              </h4>
                            </div>

                            {/* Bottom Row: Room, Instructor, and Hover Quick Actions */}
                            <div
                              className="pt-1 border-t flex items-center justify-between gap-1 text-[10px] font-bold"
                              style={{ borderColor: `${pal.darkMatchingColor}20`, color: pal.darkMatchingColor }}
                            >
                              <div className="flex items-center gap-2 truncate font-bold" style={{ color: pal.darkMatchingColor }}>
                                <span className="flex items-center gap-1 truncate" style={{ color: pal.darkMatchingColor }}>
                                  <MapPin className="w-3 h-3 shrink-0" style={{ color: pal.darkMatchingColor }} />
                                  <span className="truncate">{slot.room}</span>
                                </span>
                                <span className="hidden sm:flex items-center gap-1 truncate font-medium" style={{ color: pal.darkMatchingColor }}>
                                  <User className="w-3 h-3 shrink-0" style={{ color: pal.darkMatchingColor }} />
                                  <span className="truncate">{slot.instructor}</span>
                                </span>
                              </div>

                              {/* Quick Hover Controls (Edit, Delete, Resize) */}
                              {canEdit && (
                                <div
                                  onClick={(e) => e.stopPropagation()}
                                  className="opacity-0 group-hover:opacity-100 transition-opacity flex items-center gap-1 bg-white/90 dark:bg-black/60 rounded-lg p-0.5 shadow-xs shrink-0"
                                >
                                  <button
                                    type="button"
                                    title="Decrease duration by 30 mins"
                                    onClick={() => {
                                      if (duration > 30) {
                                        onSlotResize(slot.id, duration - 30);
                                      }
                                    }}
                                    className="p-1 hover:bg-slate-200 dark:hover:bg-slate-700 rounded text-slate-700 dark:text-slate-200 cursor-pointer"
                                  >
                                    <Minus className="w-2.5 h-2.5" />
                                  </button>

                                  <button
                                    type="button"
                                    title="Extend duration by 30 mins"
                                    onClick={() => {
                                      onSlotResize(slot.id, duration + 30);
                                    }}
                                    className="p-1 hover:bg-slate-200 dark:hover:bg-slate-700 rounded text-slate-700 dark:text-slate-200 cursor-pointer"
                                  >
                                    <Plus className="w-2.5 h-2.5" />
                                  </button>

                                  <button
                                    type="button"
                                    title="Edit Block"
                                    onClick={() => onSlotEdit(slot)}
                                    className="p-1 hover:bg-slate-200 dark:hover:bg-slate-700 rounded text-slate-700 dark:text-slate-200 cursor-pointer"
                                  >
                                    <Pencil className="w-2.5 h-2.5" />
                                  </button>

                                  <button
                                    type="button"
                                    title="Delete Block"
                                    onClick={() => onSlotDelete(slot.id)}
                                    className="p-1 hover:bg-rose-100 dark:hover:bg-rose-900 rounded text-rose-600 cursor-pointer"
                                  >
                                    <Trash2 className="w-2.5 h-2.5" />
                                  </button>
                                </div>
                              )}
                            </div>

                            {/* Bottom Resize Drag Grip Handle */}
                            {canEdit && (
                              <div
                                title="Hold and drag to reschedule"
                                className="absolute bottom-0 inset-x-0 h-1 bg-black/10 dark:bg-white/10 hover:bg-brand cursor-ns-resize transition-colors"
                              />
                            )}
                          </motion.div>
                        );
                      })}
                    </AnimatePresence>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
