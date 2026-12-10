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
