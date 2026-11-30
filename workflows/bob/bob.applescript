on run argv
	if (count of argv) is not 1 then error "Bob Control requires one JSON request"

	set requestJSON to item 1 of argv
	tell application id "com.hezongyidev.Bob"
		request requestJSON
	end tell
end run
