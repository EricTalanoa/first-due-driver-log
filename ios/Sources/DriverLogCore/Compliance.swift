import Foundation

// Which days need a full log, and how many of them a driver has had lately. Mirrors lib/compliance.ts.
//
// Short-haul (49 CFR 395.1(e)): a day needs no log, only a time record kept by the company, when the driver
// stays within 150 air-miles of the work reporting location (Preston), returns there and is released within
// 14 hours. Drivers of trucks that need no CDL may go to 16 hours on 2 days in any 7 (395.1(e)(2)); every
// First Due truck is under 26,001 lb. A day that breaks these rules needs a full record of duty status.
// Paper logs (or an app like this one, which is not an ELD) are allowed only while a log is needed on
// 8 or fewer days in any 30 (395.8(a)(1)(ii)).

public enum ShortHaul {
    public static let radiusMiles = 150.0
    public static let hours = 14.0
    public static let longHours = 16.0
    public static let longDaysPer7 = 2
    public static let logDaysPer30 = 8
    /// From this many log days in the last 30, finishing a log day shows the ELD warning (about two LD trips).
    public static let warnFrom = 5
    /// How close a finishing place must be to the Preston office to count as back at the office.
    static let homeMiles = 10.0
}

/// A stretch of work, from reporting for duty to release, with no 10-hour rest in between.
public struct Shift: Equatable, Sendable {
    public var entries: [Entry]
    public var start: Date
    public var end: Date
    public var reasons: [String]
}

private func milesFromPreston(_ place: String) -> Double? {
    guard !place.isEmpty, let c = Places.city(of: place) else { return nil }
    let home = Office.preston.point
    return straightMiles(c.lat, c.lon, home.lat, home.lon)
}

private func hoursText(_ t: TimeInterval) -> String {
    let m = Int((t / 60).rounded())
    return "\(m / 60)h \(String(format: "%02d", m % 60))m"
}

/// Groups work into shifts: a new one starts after 10 or more hours off, as for the hours-of-service clocks.
/// Each shift lists why it isn't short-haul (empty when it is). `now` closes an entry being recorded.
public func shifts(_ entries: [Entry], now: Date) -> [Shift] {
    let closed = entries.map { e -> Entry in var c = e; c.end = e.end ?? now; return c }
    let work = closed.filter { ($0.status == .driving || $0.status == .onDuty) && $0.end! > $0.start }.sorted { $0.start < $1.start }
    var out: [Shift] = []
    for e in work {
        if let last = out.last, e.start.timeIntervalSince(last.end) < 10 * 3600 {
            out[out.count - 1].entries.append(e)
            out[out.count - 1].end = max(last.end, e.end!)
        } else {
            out.append(Shift(entries: [e], start: e.start, end: e.end!, reasons: []))
        }
    }
    for i in out.indices {
        let s = out[i]
        // Off-duty stops inside a shift (a short hotel night, lunch) still say where the driver was.
        let inside = closed.filter { $0.start < s.end && $0.end! > s.start }
        let places = inside.flatMap { [$0.from, $0.to] }.filter { !$0.isEmpty }
        var reasons: [String] = []
        if places.contains(where: { $0.hasPrefix(Places.hotelPrefix) }) { reasons.append("Hotel stop: not back at Preston") }
        if let far = places.first(where: { (milesFromPreston($0) ?? 0) > ShortHaul.radiusMiles }) {
            let name = far.hasPrefix(Places.hotelPrefix) ? String(far.dropFirst(Places.hotelPrefix.count)) : far
            reasons.append("\(name) is more than \(Int(ShortHaul.radiusMiles)) air-miles from Preston")
        }
        let lastWork = s.entries[s.entries.count - 1]
        let endPlace = (lastWork.to.isEmpty ? lastWork.from : lastWork.to).trimmingCharacters(in: .whitespaces)
        let endMiles = endPlace == Places.preston ? 0 : milesFromPreston(endPlace)
        if let endMiles, endMiles > ShortHaul.homeMiles, !reasons.contains(where: { $0.hasPrefix("Hotel") }) {
            reasons.append("Ended at \(endPlace), not back at Preston")
        }
        let span = s.end.timeIntervalSince(s.start)
        if span > ShortHaul.longHours * 3600 {
            reasons.append("Released after \(hoursText(span)) (short-haul allows \(Int(ShortHaul.hours)), or \(Int(ShortHaul.longHours)) twice a week)")
        } else if span > ShortHaul.hours * 3600 {
            // 395.1(e)(2): up to 16 hours on 2 days in any 7 consecutive days.
            let longBefore = out[..<i].filter { $0.start > s.start.addingTimeInterval(-7 * 86_400) && $0.end.timeIntervalSince($0.start) > ShortHaul.hours * 3600 }.count
            if longBefore >= ShortHaul.longDaysPer7 {
                reasons.append("Released after \(hoursText(span)): the third day over \(Int(ShortHaul.hours)) hours in 7 days")
            }
        }
        out[i].reasons = reasons
    }
    return out
}

public struct DayKind: Equatable, Sendable {
    public enum Kind: String, Sendable { case none, shortHaul, log }
    public var kind: Kind
    public var reasons: [String]
    /// Time record for the day: first report for duty, last release, and time on duty (driving + on duty).
    public var reported: Date?
    public var released: Date?
    public var onDuty: TimeInterval
}

private func shiftDays(_ s: Shift, clock: Clock) -> Set<String> {
    Set(s.entries.flatMap { [clock.dayKey($0.start), clock.dayKey(max($0.start, $0.end!.addingTimeInterval(-1)))] })
}

/// Whether `day` needs a full log, why, and its time record.
public func classifyDay(_ entries: [Entry], day: String, clock: Clock, now: Date, shifts all: [Shift]? = nil) -> DayKind {
    let list = all ?? shifts(entries, now: now)
    let touching = list.filter { shiftDays($0, clock: clock).contains(day) }
    guard !touching.isEmpty else { return DayKind(kind: .none, reasons: [], reported: nil, released: nil, onDuty: 0) }
    var reasons: [String] = []
    for r in touching.flatMap(\.reasons) where !reasons.contains(r) { reasons.append(r) }
    let work = touching.flatMap(\.entries).filter { clock.dayKey($0.start) == day || clock.dayKey($0.end!.addingTimeInterval(-1)) == day }
    return DayKind(kind: reasons.isEmpty ? .shortHaul : .log, reasons: reasons,
                   reported: touching.map(\.start).min(), released: touching.map(\.end).max(),
                   onDuty: work.reduce(0) { $0 + $1.end!.timeIntervalSince($1.start) })
}

/// The log days among the 30 days ending on `day` (that day included), newest first.
public func logDaysIn30(_ entries: [Entry], day: String, clock: Clock, now: Date) -> [String] {
    let first = Clock.shift(day, by: -29)
    var days = Set<String>()
    for s in shifts(entries, now: now) where !s.reasons.isEmpty {
        for d in shiftDays(s, clock: clock) where d >= first && d <= day { days.insert(d) }
    }
    return days.sorted(by: >)
}

public struct EldWarning: Equatable, Sendable {
    public enum Level: String, Sendable { case warn, over }
    public var level: Level
    public var title: String
    public var text: String
}

/// What to tell the driver after a log day ends, or nil when there's nothing to say yet.
public func eldWarning(_ count: Int) -> EldWarning? {
    let max = ShortHaul.logDaysPer30
    if count > max {
        return EldWarning(level: .over, title: "An ELD is needed", text: "You've needed a full log on \(count) days in the last 30. After \(max), federal rules require those logs on a registered ELD, not on paper or this app. Tell the office before your next LD trip.")
    }
    if count >= ShortHaul.warnFrom {
        let next = count == max ? "The next log day" : "After \(max - count) more, the next log day"
        return EldWarning(level: .warn, title: "\(count) of \(max) log days used", text: "You've needed a full log on \(count) of the last 30 days. Up to \(max) can be kept on paper or in this app. \(next) in this 30-day window has to go on a registered ELD. Check with the office before taking another LD trip.")
    }
    return nil
}
