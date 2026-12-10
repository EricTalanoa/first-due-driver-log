import XCTest
@testable import DriverLogCore

/// Short-haul or log day and the 8-in-30 count. Same cases and numbers as tests/unit/compliance.test.ts.
final class ComplianceTests: XCTestCase {
    let pacific = TimeZone(identifier: "America/Los_Angeles")!
    var clock: Clock { Clock(zone: pacific) }
    let later = ISO.date("2027-06-01T00:00:00Z")!
    let hotel = Places.hotel("Spokane Valley, WA")

    func at(_ day: String, _ t: String) -> Date { try! clock.date(day: day, time: t) }

    func local(_ date: String, _ clockIn: String = "07:45", _ clockOut: String = "16:00", _ load: String = "Issaquah", _ unload: String = "Seattle") -> [Entry] {
        try! planSimpleDay(SimpleDay(date: date, jobs: [Job(load: load, unload: unload)], clockIn: clockIn, clockOut: clockOut, lunch: 30), zone: pacific).entries
    }

    func e(_ status: Status, _ day: String, _ a: String, _ b: String, _ from: String, _ to: String = "", _ note: String = "") -> Entry {
        Entry(status: status, start: at(day, a), end: at(day, b), from: from, to: to, miles: status == .driving ? 100 : nil, note: note)
    }

    /// Out to a Spokane hotel, a work day there, and (optionally) home the third day.
    func trip(_ d1: String, _ d2: String, _ d3: String?) -> [Entry] {
        var out = [
            e(.onDuty, d1, "06:30", "06:45", Places.preston, "", "Pre-trip inspection" + Places.ldMark),
            e(.driving, d1, "06:45", "11:30", Places.preston, hotel, "Driving"),
            e(.onDuty, d1, "11:30", "12:00", hotel, "", "Post-trip inspection"),
            e(.onDuty, d2, "07:00", "12:00", hotel, "", "Pre-trip inspection" + Places.ldMark),
        ]
        if let d3 {
            out += [e(.onDuty, d3, "06:00", "06:15", hotel, "", "Pre-trip inspection" + Places.ldMark), e(.driving, d3, "06:15", "11:00", hotel, Places.preston, "Driving")]
        }
        return out
    }

    func testSimpleDayIsShortHaulWithTimeRecord() {
        let k = classifyDay(local("2026-12-01"), day: "2026-12-01", clock: clock, now: later)
        XCTAssertEqual(k.kind, .shortHaul)
        XCTAssertEqual(k.reasons, [])
        XCTAssertEqual(k.reported, at("2026-12-01", "07:45"))
        XCTAssertEqual(k.released, at("2026-12-01", "16:00"))
        XCTAssertEqual(k.onDuty, 7.75 * 3600)
        XCTAssertEqual(classifyDay(local("2026-12-01"), day: "2026-12-02", clock: clock, now: later).kind, .none)
    }

    func testFarCityNeedsLog() {
        let k = classifyDay(local("2026-12-01", "05:00", "18:00", "Issaquah", "Spokane"), day: "2026-12-01", clock: clock, now: later)
        XCTAssertEqual(k.kind, .log)
        XCTAssertTrue(k.reasons.joined().contains("Spokane, WA is more than 150 air-miles from Preston"))
        XCTAssertEqual(classifyDay(local("2026-12-01", "06:00", "19:00", "Seattle", "Portland"), day: "2026-12-01", clock: clock, now: later).kind, .shortHaul)
    }

    func testSixteenHourAllowanceTwiceAWeek() {
        XCTAssertEqual(shifts(["2026-12-01", "2026-12-02", "2026-12-03"].flatMap { local($0, "05:00", "20:00") }, now: later).count, 1)
        let spaced = ["2026-12-01", "2026-12-03", "2026-12-05"].flatMap { local($0, "05:00", "20:00") }
        XCTAssertEqual(classifyDay(spaced, day: "2026-12-01", clock: clock, now: later).kind, .shortHaul)
        XCTAssertEqual(classifyDay(spaced, day: "2026-12-03", clock: clock, now: later).kind, .shortHaul)
        let third = classifyDay(spaced, day: "2026-12-05", clock: clock, now: later)
        XCTAssertEqual(third.kind, .log)
        XCTAssertTrue(third.reasons[0].contains("third day over 14 hours"))
        XCTAssertEqual(classifyDay(spaced + local("2026-12-12", "05:00", "20:00"), day: "2026-12-12", clock: clock, now: later).kind, .shortHaul)
        let long = classifyDay(local("2026-12-01", "04:00", "20:30"), day: "2026-12-01", clock: clock, now: later)
        XCTAssertEqual(long.kind, .log)
        XCTAssertTrue(long.reasons[0].hasPrefix("Released after 16h 30m"))
    }

    func testEndingAwayFromPreston() {
        let k = classifyDay([e(.driving, "2026-12-01", "08:00", "10:00", Places.preston, "Tacoma, WA")], day: "2026-12-01", clock: clock, now: later)
        XCTAssertEqual(k.kind, .log)
        XCTAssertTrue(k.reasons[0].hasPrefix("Ended at Tacoma, WA"))
    }

    func testOvernightTripAndOpenEntry() {
        let es = trip("2026-12-01", "2026-12-02", "2026-12-03")
        XCTAssertEqual(["2026-12-01", "2026-12-02", "2026-12-03"].map { classifyDay(es, day: $0, clock: clock, now: later).kind }, [.log, .log, .log])
        let open = Entry(status: .onDuty, start: at("2026-12-01", "07:00"), from: Places.preston)
        let k = classifyDay([open], day: "2026-12-01", clock: clock, now: at("2026-12-01", "09:00"))
        XCTAssertEqual(k.kind, .shortHaul)
        XCTAssertEqual(k.onDuty, 2 * 3600)
    }

    func testLogDaysInRolling30() {
        let es = trip("2026-11-02", "2026-11-03", "2026-11-04") + trip("2026-11-20", "2026-11-21", "2026-11-22") + local("2026-12-10")
        XCTAssertEqual(logDaysIn30(es, day: "2026-11-22", clock: clock, now: later), ["2026-11-22", "2026-11-21", "2026-11-20", "2026-11-04", "2026-11-03", "2026-11-02"])
        XCTAssertEqual(logDaysIn30(es, day: "2026-12-02", clock: clock, now: later).count, 5)
        XCTAssertEqual(logDaysIn30(es, day: "2026-12-10", clock: clock, now: later).count, 3)
    }

    func testWarningWording() {
        XCTAssertNil(eldWarning(4))
        XCTAssertEqual(eldWarning(5)?.title, "5 of 8 log days used")
        XCTAssertTrue(eldWarning(6)!.text.contains("After 2 more"))
        XCTAssertTrue(eldWarning(8)!.text.contains("The next log day"))
        XCTAssertEqual(eldWarning(9)?.level, .over)
        XCTAssertEqual(eldWarning(9)?.title, "An ELD is needed")
    }
}

/// Daily signature and the weekly limit. Same numbers as tests/unit/signature.test.ts.
final class SignatureTests: XCTestCase {
    let clock = Clock(zone: TimeZone(identifier: "America/Los_Angeles")!)
    let d = "2026-12-01"
    func at(_ t: String, _ day: String? = nil) -> Date { try! clock.date(day: day ?? d, time: t) }
    var day: [Entry] {
        [Entry(id: "a", status: .onDuty, start: at("07:00"), end: at("09:00"), from: "Preston", note: "Loading"),
         Entry(id: "b", status: .driving, start: at("09:00"), end: at("11:00"), from: "Preston", to: "Seattle", miles: 30.04, note: "Loading")]
    }
    func cert(_ fp: String, _ t: String = "17:00") -> Certification {
        Certification(day: d, signedAt: at(t), driverName: "Sam", vehicle: "12", fingerprint: fp, reason: nil)
    }

    func testFnvMatchesWebsite() {
        XCTAssertEqual(fnv64(""), "cbf29ce484222325")
        XCTAssertEqual(fnv64("a"), "af63dc4c8601ec8c")
        XCTAssertEqual(fnv64("foobar"), "85944171f73967e8")
        XCTAssertEqual(fingerprint(day, day: d, clock: clock), "09e579270780614b")
    }

    func testFingerprintFollowsWhatTheLogShows() {
        let fp = fingerprint(day, day: d, clock: clock)
        XCTAssertEqual(fingerprint(day.reversed(), day: d, clock: clock), fp)
        var b = day[1]; b.miles = 30.0
        XCTAssertEqual(fingerprint([day[0], b], day: d, clock: clock), fp)
        b.miles = 31
        XCTAssertNotEqual(fingerprint([day[0], b], day: d, clock: clock), fp)
        var c = day[1]; c.document = "BL-1"
        XCTAssertNotEqual(fingerprint([day[0], c], day: d, clock: clock), fp)
    }

    func testStates() {
        let fp = fingerprint(day, day: d, clock: clock)
        XCTAssertEqual(signatureState([], entries: [], active: nil, day: d, clock: clock), .none)
        XCTAssertEqual(signatureState([], entries: day, active: nil, day: d, clock: clock), .unsigned)
        XCTAssertEqual(signatureState([cert(fp)], entries: day, active: nil, day: d, clock: clock), .signed(cert(fp)))
        var edited = day; edited[1].miles = 40
        XCTAssertEqual(signatureState([cert(fp)], entries: edited, active: nil, day: d, clock: clock), .changed(cert(fp)))
        var again = cert(fingerprint(edited, day: d, clock: clock), "18:00"); again.reason = "Odometer miles"
        XCTAssertEqual(signatureState([again, cert(fp)], entries: edited, active: nil, day: d, clock: clock), .signed(again))
        let open = Entry(status: .onDuty, start: at("12:00"))
        XCTAssertEqual(signatureState([], entries: day, active: open, day: d, clock: clock), .open)
        XCTAssertEqual(signatureState([], entries: day, active: open, day: "2026-11-30", clock: clock), .none)
    }

    func testWeeklyLimit() {
        let days = ["2026-11-24", "2026-11-25", "2026-11-26", "2026-11-27", "2026-11-28", "2026-11-29", "2026-11-30"]
        let es = days.enumerated().map { i, day in Entry(id: "w\(i)", status: .onDuty, start: at("06:00", day), end: at("15:00", day)) }
        let now = at("16:00", "2026-11-30")
        XCTAssertEqual(HosClocks(entries: es, now: now).cycle / 3600, 7)
        XCTAssertEqual(HosClocks(entries: es, now: now, sixtySeven: true).cycle / 3600, -3)
    }
}
