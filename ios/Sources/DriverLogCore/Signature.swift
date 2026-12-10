import Foundation

// The driver's daily signature: "I certify these entries are true and correct" (49 CFR 395.8(f)(7)).
// FMCSA guidance (395.8 Q28) lets a non-ELD app's log be signed electronically and shown on screen at an
// inspection. Each signature stores a fingerprint of the day's entries, so a later change shows as
// "changed after signing" until the driver signs again and says why. Mirrors lib/signature.ts.

public let certifyText = "I certify these entries are true and correct."

public struct Certification: Codable, Equatable, Sendable {
    public var day: String
    public var signedAt: Date
    public var driverName: String
    public var vehicle: String
    public var fingerprint: String
    public var reason: String?

    public init(day: String, signedAt: Date, driverName: String, vehicle: String, fingerprint: String, reason: String?) {
        self.day = day
        self.signedAt = signedAt
        self.driverName = driverName
        self.vehicle = vehicle
        self.fingerprint = fingerprint
        self.reason = reason
    }
}

/// A row of `public.certifications`.
public struct CertificationRow: Codable, Equatable, Sendable {
    public var day: String
    public var signed_at: String
    public var driver_name: String
    public var vehicle: String
    public var fingerprint: String
    public var reason: String?

    public init(day: String, signed_at: String, driver_name: String, vehicle: String, fingerprint: String, reason: String?) {
        self.day = day
        self.signed_at = signed_at
        self.driver_name = driver_name
        self.vehicle = vehicle
        self.fingerprint = fingerprint
        self.reason = reason
    }

    public var certification: Certification? {
        guard let t = ISO.date(signed_at) else { return nil }
        return Certification(day: day, signedAt: t, driverName: driver_name, vehicle: vehicle, fingerprint: fingerprint, reason: reason)
    }
}

/// FNV-1a, 64-bit, over UTF-8: the same number on the website and the iPhone. Not a security measure; the history is.
public func fnv64(_ text: String) -> String {
    var h: UInt64 = 0xcbf29ce484222325
    for b in text.utf8 {
        h ^= UInt64(b)
        h = h &* 0x100000001b3
    }
    let hex = String(h, radix: 16)
    return String(repeating: "0", count: 16 - hex.count) + hex
}

/// The finished entries that touch `day`, oldest first.
public func finishedEntries(_ entries: [Entry], day: String, clock: Clock) -> [Entry] {
    let (s, e) = clock.bounds(day)
    return entries.filter { x in x.end.map { x.start < e && $0 > s } ?? false }
        .sorted { $0.start != $1.start ? $0.start < $1.start : $0.id < $1.id }
}

/// A fingerprint of what the day says: every field the log shows, in a fixed format.
public func fingerprint(_ entries: [Entry], day: String, clock: Clock) -> String {
    func ms(_ d: Date) -> String { String(Int64((d.timeIntervalSince1970 * 1000).rounded())) }
    let rows = finishedEntries(entries, day: day, clock: clock).map { e -> String in
        let miles = e.miles.map { String(Int64(($0 * 10).rounded())) } ?? ""
        return [e.id, e.status.rawValue, ms(e.start), ms(e.end!), e.from, e.to, miles, e.note, e.document ?? "", e.shipper ?? "", e.commodity ?? ""].joined(separator: "\u{1F}")
    }
    return fnv64(day + "\u{1E}" + rows.joined(separator: "\u{1E}"))
}

public enum SignatureState: Equatable, Sendable {
    /// Nothing logged that day.
    case none
    /// Still recording: sign after clocking out.
    case open
    case unsigned
    case signed(Certification)
    /// Signed, then the day changed: sign again with a reason.
    case changed(Certification)
}

public func signatureState(_ certs: [Certification], entries: [Entry], active: Entry?, day: String, clock: Clock) -> SignatureState {
    if let active, active.start < clock.bounds(day).end { return .open }
    if finishedEntries(entries, day: day, clock: clock).isEmpty { return .none }
    guard let latest = certs.filter({ $0.day == day }).max(by: { $0.signedAt < $1.signedAt }) else { return .unsigned }
    return latest.fingerprint == fingerprint(entries, day: day, clock: clock) ? .signed(latest) : .changed(latest)
}
