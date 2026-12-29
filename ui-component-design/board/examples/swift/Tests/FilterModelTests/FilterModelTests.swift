import Foundation
import Testing
import FilterModel
struct Contract: Decodable {
    struct Case: Decodable {
        struct Observation: Decodable { let selection: String?; let open: Bool; let triggerIcon: String }
        let id: String; let initial: FilterState; let actions: [FilterAction]; let expected: Observation
    }
    let cases: [Case]
}
@Test func portableCases() throws {
    let here = URL(fileURLWithPath: #filePath)
    let board = (0..<5).reduce(here) { url, _ in url.deletingLastPathComponent() }
    let fixture = board.appendingPathComponent("components/status-filter/contract.json")
    let contract = try JSONDecoder().decode(Contract.self, from: Data(contentsOf: fixture))
    #expect(!contract.cases.isEmpty)
    for item in contract.cases {
        var state = item.initial
        for action in item.actions { state.apply(action) }
        #expect(state.selection == item.expected.selection, Comment(rawValue: item.id))
        #expect(state.open == item.expected.open, Comment(rawValue: item.id))
        #expect(state.triggerIcon == item.expected.triggerIcon, Comment(rawValue: item.id))
    }
}
