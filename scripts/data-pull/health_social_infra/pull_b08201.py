"""Pull B08201: b08201_vehicles_by_household_size.  Usage: python pull_b08201.py [--years 2023,2024] [--geos state,county,place,zcta]"""
import os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import acs_engine, specs

if __name__ == '__main__':
    acs_engine.main(specs.SPECS['b08201'])
