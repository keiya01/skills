public struct FilterState: Codable, Equatable {
    public var selection: String?
    public var open: Bool
    public var triggerIcon: String {
        switch selection {
        case "pending": "box"
        case "completed": "checked-box"
        case "all": "list"
        default: "filter"
        }
    }
    public mutating func apply(_ action: FilterAction) {
        switch action.type {
        case "open": open = true
        case "close": open = false
        case "select": if open, let value = action.value, ["pending", "completed", "all"].contains(value) { selection = value; open = false }
        default: break
        }
    }
}
public struct FilterAction: Codable { public let type: String; public let value: String? }
